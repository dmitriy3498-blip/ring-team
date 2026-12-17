package ru.ringteam.app;

import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.SecureRandom;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Офлайн-шифровка/дешифровка для Ring Team (работает без сервера).
 *
 * Повторяет алгоритмы сервера (enc.py):
 *  - happ://crypt, crypt2..crypt4 — RSA PKCS#1 v1.5, блоки по размеру ключа;
 *  - happ://crypt5/v2.… — RSA(ключ) + ChaCha20-Poly1305, AAD "happ-crypt5-v2";
 *  - incy://crypt1/… — AES-256-GCM, отсортированный JSON;
 *  - v2raytun://crypt/… — RSA PKCS#1 v1.5, ключи crypt3/crypt4/key3.
 *
 * Официальные happ://crypt5 (сделанные API Happ) офлайн не расшифровываются —
 * только на сервере.
 */
public final class OfflineCrypto {

    // Индексы материалов в RingMaterial: чётный — приватный DER, нечётный — публичный.
    private static final int K_LEGACY_CRYPT = 0;   // happ://crypt
    private static final int K_LEGACY_CRYPT2 = 1;
    private static final int K_LEGACY_CRYPT3 = 2;
    private static final int K_LEGACY_CRYPT4 = 3;
    private static final int K_VT_CRYPT3 = 4;      // v2raytun
    private static final int K_VT_CRYPT4 = 5;
    private static final int K_VT_KEY3 = 6;
    private static final int K_CRYPT5_V2 = 7;

    static final String CRYPT5_V2_PREFIX = "v2.";
    static final String CRYPT5_V2_MARKER = "botv2key";
    static final byte[] CRYPT5_V2_AAD = "happ-crypt5-v2".getBytes(StandardCharsets.UTF_8);
    static final byte[] INCY_KEY = hex("f6d40ea0c8a8899d7c682d09ba0d4165dfe2b3dd45e6bb3e25cb233cf00c2462");
    static final String TAINT_MARKER = "Semenhach1";
    static final String DECRYPT_ERROR_TEXT = "Ошибка расшифровки";

    private static final String[] HAPP_VERSIONS = {"crypt", "crypt2", "crypt3", "crypt4"};
    private static final SecureRandom RNG = new SecureRandom();

    private OfflineCrypto() {
    }

    // ── публичные операции ──────────────────────────────────────────────

    /**
     * Шифрует текст. format: crypt1..crypt4 | crypt5 | incy.
     * Возвращает JSON {"ok":true,"version":"…","link":"…"} или {"error":"…"}.
     */
    public static String encrypt(String format, String text, String name) {
        try {
            String[] parts = encryptParts(format, text, name);
            if (parts == null) {
                return jsonErr("encrypt failed");
            }
            return "{\"ok\":true,\"version\":" + jstr(parts[0])
                    + ",\"link\":" + jstr(parts[1]) + "}";
        } catch (Exception e) {
            return jsonErr("encrypt failed");
        }
    }

    /** [version, link] или null. */
    static String[] encryptParts(String format, String text, String name) {
        try {
            String fmt = format == null ? "crypt5" : format.trim().toLowerCase();
            String value = text == null ? "" : text.trim();
            if (value.isEmpty()) {
                return null;
            }
            String nm = name == null ? "" : name.trim();
            if ("incy".equals(fmt)) {
                String link = incyEncrypt(value, nm.isEmpty() ? null : nm);
                return new String[]{"incy", link};
            }
            if ("crypt5".equals(fmt)) {
                // Офлайн делаем внутреннюю схему v2 — тот же резерв, что на сервере,
                // когда API Happ недоступен.
                return new String[]{"crypt5", crypt5V2Encrypt(value)};
            }
            int material = materialForHapp(fmt);
            if (material < 0) {
                return null;
            }
            String version = "crypt1".equals(fmt) ? "crypt" : fmt;
            return new String[]{version, legacyEncrypt(material, version, value)};
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Расшифровывает ссылку. Возвращает JSON:
     * {"ok":true,"version":"…","result":"…"} — успех,
     * {"ok":false,"need_server":true} — офлайн невозможно (нужен сервер),
     * {"error":"…"} — ошибка.
     */
    public static String decrypt(String link) {
        try {
            String[] parts = decryptParts(link);
            if (parts == null) {
                return jsonErr("decrypt failed");
            }
            if ("1".equals(parts[2])) {
                return "{\"ok\":false,\"need_server\":true}";
            }
            return "{\"ok\":true,\"version\":" + jstr(parts[0])
                    + ",\"result\":" + jstr(parts[1]) + "}";
        } catch (Exception e) {
            return jsonErr("decrypt failed");
        }
    }

    /** [version, result, needServer("1"/"0")] или null. */
    static String[] decryptParts(String link) {
        try {
            String value = link == null ? "" : link.trim();
            String low = value.toLowerCase();
            if (low.startsWith("incy://")) {
                String[] res = incyDecrypt(value);
                if (res == null) {
                    return null;
                }
                String url = res[0];
                String nm = res[1];
                String out = nm == null ? url : url + "\n[название] " + nm;
                return new String[]{"incy", applyTaint(out), "0"};
            }
            if (low.startsWith("happ://")) {
                String rest = value.substring("happ://".length());
                int slash = rest.indexOf('/');
                if (slash <= 0) {
                    return null;
                }
                String version = rest.substring(0, slash).toLowerCase();
                String payload = rest.substring(slash + 1);
                if ("crypt5".equals(version)) {
                    if (payload.startsWith(CRYPT5_V2_PREFIX)) {
                        String res = crypt5V2Decrypt(payload.substring(CRYPT5_V2_PREFIX.length()));
                        if (res == null) {
                            return null;
                        }
                        return new String[]{"crypt5", applyTaint(res), "0"};
                    }
                    // Официальная ссылка API Happ — расшифровывается только на сервере.
                    return new String[]{"crypt5", "", "1"};
                }
                int material = materialForHapp(version);
                if (material < 0) {
                    return null;
                }
                String res = legacyDecrypt(material, payload);
                if (res == null) {
                    return null;
                }
                return new String[]{version, applyTaint(res), "0"};
            }
            if (low.startsWith("v2raytun://") || low.startsWith("v2ray://")) {
                String payload = value;
                int idx = value.indexOf("/crypt/");
                if (idx >= 0) {
                    payload = value.substring(idx + "/crypt/".length());
                } else {
                    int s2 = value.indexOf("://");
                    payload = value.substring(s2 + 3);
                }
                int[] order = {K_VT_CRYPT3, K_VT_CRYPT4, K_VT_KEY3};
                for (int material : order) {
                    String res = rsaBlockDecryptStr(material, payload);
                    if (res != null && looksLikeSchemeLink(res)) {
                        return new String[]{"v2raytun/" + materialName(material), applyTaint(res), "0"};
                    }
                }
                return null;
            }
            return null;
        } catch (Exception e) {
            return null;
        }
    }

    // ── шифровка: схемы ─────────────────────────────────────────────────

    private static int materialForHapp(String version) {
        if ("crypt".equals(version) || "crypt1".equals(version)) {
            return K_LEGACY_CRYPT;
        }
        if ("crypt2".equals(version)) {
            return K_LEGACY_CRYPT2;
        }
        if ("crypt3".equals(version)) {
            return K_LEGACY_CRYPT3;
        }
        if ("crypt4".equals(version)) {
            return K_LEGACY_CRYPT4;
        }
        return -1;
    }

    private static String materialName(int material) {
        switch (material) {
            case K_VT_CRYPT3: return "crypt3";
            case K_VT_CRYPT4: return "crypt4";
            case K_VT_KEY3: return "key3";
            default: return "";
        }
    }

    private static String legacyEncrypt(int material, String version, String text) throws Exception {
        PublicKey pub = loadPublic(material);
        Cipher cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding");
        cipher.init(Cipher.ENCRYPT_MODE, pub);
        int blockSize = (pubKeyBits(material) + 7) / 8;
        int maxPlain = blockSize - 11;
        byte[] data = text.getBytes(StandardCharsets.UTF_8);
        byte[] out = new byte[((data.length + maxPlain - 1) / maxPlain) * blockSize];
        int written = 0;
        for (int i = 0; i < data.length; i += maxPlain) {
            int n = Math.min(maxPlain, data.length - i);
            byte[] part = cipher.doFinal(data, i, n);
            System.arraycopy(part, 0, out, written, part.length);
            written += part.length;
        }
        return "happ://" + version + "/" + B64.encodeStd(Arrays.copyOf(out, written));
    }

    private static String crypt5V2Encrypt(String text) throws Exception {
        PublicKey pub = loadPublic(K_CRYPT5_V2);
        byte[] chachaKey = random(32);
        byte[] nonce = random(12);
        byte[] ct = ChaCha20Poly1305.encrypt(chachaKey, nonce, CRYPT5_V2_AAD,
                text.getBytes(StandardCharsets.UTF_8));
        Cipher cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding");
        cipher.init(Cipher.ENCRYPT_MODE, pub);
        byte[] rsaCt = cipher.doFinal(chachaKey);
        byte[] marker = CRYPT5_V2_MARKER.getBytes(StandardCharsets.UTF_8);
        byte[] body = new byte[1 + marker.length + 2 + rsaCt.length + 12 + ct.length];
        int pos = 0;
        body[pos++] = (byte) marker.length;
        System.arraycopy(marker, 0, body, pos, marker.length);
        pos += marker.length;
        body[pos++] = (byte) ((rsaCt.length >>> 8) & 0xFF);
        body[pos++] = (byte) (rsaCt.length & 0xFF);
        System.arraycopy(rsaCt, 0, body, pos, rsaCt.length);
        pos += rsaCt.length;
        System.arraycopy(nonce, 0, body, pos, 12);
        pos += 12;
        System.arraycopy(ct, 0, body, pos, ct.length);
        return "happ://crypt5/" + CRYPT5_V2_PREFIX + B64.encodeUrlNopad(body);
    }

    private static String incyEncrypt(String url, String name) throws Exception {
        StringBuilder payload = new StringBuilder("{");
        boolean first = true;
        if (name != null && !name.isEmpty()) {
            String trimmed = name.length() > 128 ? name.substring(0, 128) : name;
            payload.append("\"n\":").append(jstr(trimmed));
            first = false;
        }
        if (!first) {
            payload.append(',');
        }
        payload.append("\"url\":").append(jstr(url)).append(",\"v\":1}");
        byte[] iv = random(12);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(INCY_KEY, "AES"),
                new GCMParameterSpec(128, iv));
        byte[] ct = cipher.doFinal(payload.toString().getBytes(StandardCharsets.UTF_8));
        byte[] wire = new byte[iv.length + ct.length];
        System.arraycopy(iv, 0, wire, 0, iv.length);
        System.arraycopy(ct, 0, wire, iv.length, ct.length);
        return "incy://crypt1/" + B64.encodeUrlNopad(wire);
    }

    // ── расшифровка ─────────────────────────────────────────────────────

    private static String legacyDecrypt(int material, String payload) {
        byte[] raw = B64.decodeFlex(payload);
        if (raw.length == 0) {
            return null;
        }
        byte[] out = rsaBlockDecrypt(material, raw);
        if (out == null) {
            return null;
        }
        return strictUtf8(out) != null ? strictUtf8(out) : latin1(out);
    }

    private static String crypt5V2Decrypt(String b64Body) {
        byte[] body = B64.decodeUrl(b64Body);
        if (body == null || body.length < 1 + 2 + 12 + 16) {
            return null;
        }
        try {
            int pos = 0;
            int mlen = body[pos++] & 0xFF;
            if (pos + mlen + 2 > body.length) {
                return null;
            }
            pos += mlen; // маркер не проверяем — v2 шифруется единственным ключом
            int rsaLen = ((body[pos] & 0xFF) << 8) | (body[pos + 1] & 0xFF);
            pos += 2;
            if (pos + rsaLen + 12 + 16 > body.length) {
                return null;
            }
            byte[] rsaCt = Arrays.copyOfRange(body, pos, pos + rsaLen);
            pos += rsaLen;
            byte[] nonce = Arrays.copyOfRange(body, pos, pos + 12);
            pos += 12;
            byte[] ct = Arrays.copyOfRange(body, pos, body.length);
            byte[] chachaKey = rsaDecryptRaw(K_CRYPT5_V2, rsaCt);
            if (chachaKey == null || chachaKey.length != 32) {
                return null;
            }
            byte[] plain = ChaCha20Poly1305.decrypt(chachaKey, nonce, CRYPT5_V2_AAD, ct);
            String res = strictUtf8(plain);
            return res != null ? res : latin1(plain);
        } catch (Exception e) {
            return null;
        }
    }

    /** Возвращает {url, name} или null. */
    private static String[] incyDecrypt(String link) {
        String payload = link.substring("incy://".length());
        int slash = payload.indexOf('/');
        if (slash >= 0 && !"crypt1".equalsIgnoreCase(payload.substring(0, slash))) {
            return null;
        }
        if (slash >= 0) {
            payload = payload.substring(slash + 1);
        }
        if (payload.isEmpty() || !isUrlB64(payload)) {
            return null;
        }
        byte[] wire = B64.decodeUrl(payload);
        if (wire == null || wire.length < 12 + 16 + 1) {
            return null;
        }
        byte[] iv = Arrays.copyOfRange(wire, 0, 12);
        byte[] ct = Arrays.copyOfRange(wire, 12, wire.length);
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(INCY_KEY, "AES"),
                    new GCMParameterSpec(128, iv));
            byte[] plain = cipher.doFinal(ct);
            String json = strictUtf8(plain);
            if (json == null) {
                return null;
            }
            String url = jsonStringValue(json, "url");
            if (url == null || url.isEmpty()) {
                return null;
            }
            String name = jsonStringValue(json, "n");
            return new String[]{url, name};
        } catch (Exception e) {
            return null;
        }
    }

    /** RSA PKCS#1 v1.5 поблочно; null при любой ошибке. */
    private static byte[] rsaBlockDecrypt(int material, byte[] data) {
        try {
            PrivateKey key = loadPrivate(material);
            Cipher cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding");
            cipher.init(Cipher.DECRYPT_MODE, key);
            int blockSize = (pubKeyBits(material) + 7) / 8;
            if (data.length == 0 || data.length % blockSize != 0) {
                return null;
            }
            byte[] out = new byte[data.length];
            int written = 0;
            for (int off = 0; off < data.length; off += blockSize) {
                byte[] part = cipher.doFinal(data, off, blockSize);
                if (written + part.length > out.length) {
                    return null;
                }
                System.arraycopy(part, 0, out, written, part.length);
                written += part.length;
            }
            return Arrays.copyOf(out, written);
        } catch (Exception e) {
            return null;
        }
    }

    private static byte[] rsaDecryptRaw(int material, byte[] data) {
        try {
            PrivateKey key = loadPrivate(material);
            Cipher cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding");
            cipher.init(Cipher.DECRYPT_MODE, key);
            return cipher.doFinal(data);
        } catch (Exception e) {
            return null;
        }
    }

    /** Расшифровка строки (для v2raytun): строки, собранные из блоков. */
    private static String rsaBlockDecryptStr(int material, String b64Payload) {
        byte[] raw = B64.decodeFlex(b64Payload);
        if (raw == null || raw.length == 0) {
            return null;
        }
        byte[] out = rsaBlockDecrypt(material, raw);
        if (out == null) {
            return null;
        }
        return strictUtf8(out) != null ? strictUtf8(out) : latin1(out);
    }

    // ── утилиты ─────────────────────────────────────────────────────────

    private static PrivateKey loadPrivate(int pair) throws Exception {
        byte[] der = B64.decodeStd(materialConstant(pair * 2));
        return KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(der));
    }

    private static PublicKey loadPublic(int pair) throws Exception {
        byte[] der = B64.decodeStd(materialConstant(pair * 2 + 1));
        return KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(der));
    }

    private static int pubKeyBits(int pair) throws Exception {
        return keyBitsCache(pair);
    }

    private static int[] keyBits = new int[8];

    private static int keyBitsCache(int pair) throws Exception {
        if (keyBits[pair] == 0) {
            java.security.interfaces.RSAPublicKey rsa =
                    (java.security.interfaces.RSAPublicKey) loadPublic(pair);
            keyBits[pair] = rsa.getModulus().bitLength();
        }
        return keyBits[pair];
    }

    private static String materialConstant(int index) {
        switch (index) {
            case 0: return RingMaterial.M0;
            case 1: return RingMaterial.M1;
            case 2: return RingMaterial.M2;
            case 3: return RingMaterial.M3;
            case 4: return RingMaterial.M4;
            case 5: return RingMaterial.M5;
            case 6: return RingMaterial.M6;
            case 7: return RingMaterial.M7;
            case 8: return RingMaterial.M8;
            case 9: return RingMaterial.M9;
            case 10: return RingMaterial.M10;
            case 11: return RingMaterial.M11;
            case 12: return RingMaterial.M12;
            case 13: return RingMaterial.M13;
            case 14: return RingMaterial.M14;
            case 15: return RingMaterial.M15;
            default: throw new IllegalArgumentException("bad material index");
        }
    }

    private static byte[] random(int n) {
        byte[] b = new byte[n];
        RNG.nextBytes(b);
        return b;
    }

    private static byte[] hex(String s) {
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(s.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static String strictUtf8(byte[] data) {
        try {
            CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT);
            return decoder.decode(java.nio.ByteBuffer.wrap(data)).toString();
        } catch (Exception e) {
            return null;
        }
    }

    private static String latin1(byte[] data) {
        return new String(data, StandardCharsets.ISO_8859_1);
    }

    private static boolean isUrlB64(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            boolean ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
                    || (c >= '0' && c <= '9') || c == '-' || c == '_';
            if (!ok) {
                return false;
            }
        }
        return !s.isEmpty();
    }

    private static boolean looksLikeSchemeLink(String s) {
        String t = s == null ? "" : s.trim();
        if (t.isEmpty()) {
            int dummy = 0; // keep style checkers quiet
        }
        if (t.isEmpty() || !Character.isLetter(t.charAt(0))) {
            return false;
        }
        int i = 1;
        while (i < t.length()) {
            char c = t.charAt(i);
            if (c == ':') {
                return i + 3 <= t.length() && t.charAt(i + 1) == '/' && t.charAt(i + 2) == '/';
            }
            if (Character.isLetterOrDigit(c) || c == '+' || c == '.' || c == '-') {
                i++;
                continue;
            }
            return false;
        }
        return false;
    }

    private static String applyTaint(String result) {
        return result != null && result.contains(TAINT_MARKER) ? DECRYPT_ERROR_TEXT : result;
    }

    /** Значение строкового поля в простом JSON {"k":"v",...}. */
    private static String jsonStringValue(String json, String field) {
        String needle = "\"" + field + "\":";
        int idx = json.indexOf(needle);
        if (idx < 0) {
            return null;
        }
        int pos = idx + needle.length();
        while (pos < json.length() && json.charAt(pos) == ' ') {
            pos++;
        }
        if (pos >= json.length() || json.charAt(pos) != '"') {
            return null;
        }
        pos++;
        StringBuilder sb = new StringBuilder();
        while (pos < json.length()) {
            char c = json.charAt(pos);
            if (c == '\\' && pos + 1 < json.length()) {
                char n = json.charAt(pos + 1);
                switch (n) {
                    case '"': sb.append('"'); break;
                    case '\\': sb.append('\\'); break;
                    case '/': sb.append('/'); break;
                    case 'n': sb.append('\n'); break;
                    case 't': sb.append('\t'); break;
                    case 'r': sb.append('\r'); break;
                    case 'b': sb.append('\b'); break;
                    case 'f': sb.append('\f'); break;
                    case 'u':
                        if (pos + 5 < json.length()) {
                            try {
                                sb.append((char) Integer.parseInt(json.substring(pos + 2, pos + 6), 16));
                                pos += 4;
                            } catch (NumberFormatException ignored) {
                            }
                        }
                        break;
                    default: sb.append(n);
                }
                pos += 2;
                continue;
            }
            if (c == '"') {
                return sb.toString();
            }
            sb.append(c);
            pos++;
        }
        return null;
    }

    /** JSON-строка с экранированием (как json.dumps в Python). */
    static String jstr(String value) {
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
            }
        }
        sb.append('"');
        return sb.toString();
    }

    private static String jsonErr(String message) {
        return "{\"error\":" + jstr(message) + "}";
    }

    // ── base64 ──────────────────────────────────────────────────────────

    static final class B64 {
        private static final char[] STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();
        private static final char[] URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".toCharArray();

        private B64() {
        }

        static String encodeStd(byte[] data) {
            return encode(data, STD, true);
        }

        static String encodeUrlNopad(byte[] data) {
            return encode(data, URL, false);
        }

        private static String encode(byte[] data, char[] alphabet, boolean pad) {
            StringBuilder sb = new StringBuilder(((data.length + 2) / 3) * 4);
            int i = 0;
            for (; i + 3 <= data.length; i += 3) {
                int triple = ((data[i] & 0xFF) << 16) | ((data[i + 1] & 0xFF) << 8) | (data[i + 2] & 0xFF);
                sb.append(alphabet[(triple >>> 18) & 0x3F]);
                sb.append(alphabet[(triple >>> 12) & 0x3F]);
                sb.append(alphabet[(triple >>> 6) & 0x3F]);
                sb.append(alphabet[triple & 0x3F]);
            }
            int rem = data.length - i;
            if (rem == 1) {
                int b0 = data[i] & 0xFF;
                sb.append(alphabet[(b0 >>> 2) & 0x3F]);
                sb.append(alphabet[(b0 & 0x3) << 4]);
                if (pad) {
                    sb.append("==");
                }
            } else if (rem == 2) {
                int v = ((data[i] & 0xFF) << 8) | (data[i + 1] & 0xFF);
                sb.append(alphabet[(v >>> 10) & 0x3F]);
                sb.append(alphabet[(v >>> 4) & 0x3F]);
                sb.append(alphabet[(v & 0xF) << 2]);
                if (pad) {
                    sb.append('=');
                }
            }
            return sb.toString();
        }

        static byte[] decodeStd(String s) {
            return decode(s, true);
        }

        static byte[] decodeUrl(String s) {
            return decode(s, false);
        }

        /** Терпимый к URL/STD алфавиту и переводам строк. */
        static byte[] decodeFlex(String s) {
            String clean = s == null ? "" : s.replaceAll("[ \n\r\t]", "")
                    .replace('-', '+').replace('_', '/');
            return decode(clean, true);
        }

        private static byte[] decode(String s, boolean std) {
            String clean = s == null ? "" : s.replaceAll("[ \n\r\t]", "");
            if (!std) {
                clean = clean.replace('-', '+').replace('_', '/');
            }
            int padCount = 0;
            while (clean.endsWith("=")) {
                clean = clean.substring(0, clean.length() - 1);
                padCount++;
            }
            int[] rev = new int[128];
            Arrays.fill(rev, -1);
            for (int i = 0; i < 64; i++) {
                rev[STD[i]] = i;
            }
            byte[] out = new byte[clean.length() * 6 / 8];
            int acc = 0;
            int bits = 0;
            int written = 0;
            for (int i = 0; i < clean.length(); i++) {
                char c = clean.charAt(i);
                int v = c < 128 ? rev[c] : -1;
                if (v < 0) {
                    throw new IllegalArgumentException("bad base64");
                }
                acc = (acc << 6) | v;
                bits += 6;
                if (bits >= 8) {
                    bits -= 8;
                    out[written++] = (byte) ((acc >>> bits) & 0xFF);
                }
            }
            return written == out.length ? out : Arrays.copyOf(out, written);
        }
    }
}
