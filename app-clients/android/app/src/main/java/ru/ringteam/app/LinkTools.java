package ru.ringteam.app;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Разбор подписок: base64 (в том числе URL-safe без паддинга) и поиск
 * ссылок vless/vmess/trojan/ss в произвольном тексте.
 *
 * Раньше это жило внутри ModemService и использовало java.util.Base64,
 * которого нет на Android 7.x (minSdk 24). Здесь чистый Java-декодер,
 * поэтому код одинаково работает на API 24 и в JVM-тестах.
 */
final class LinkTools {

    private static final Pattern LINK = Pattern.compile(
            "(?i)(?:vless|vmess|trojan|ss)://[^\\s\"'<>\\\\]+");
    private static final int MAX_BASE64_DEPTH = 2;

    private LinkTools() {
    }

    /** Все ссылки из ответа источника, без дублей, в порядке появления. */
    static List<String> extractKeys(String body) {
        Set<String> out = new LinkedHashSet<>();
        collect(body, out, 0);
        return new ArrayList<>(out);
    }

    private static void collect(String text, Set<String> out, int depth) {
        if (text == null || text.isEmpty()) {
            return;
        }
        String source = text.replace("&amp;", "&").replace("&#38;", "&");
        Matcher m = LINK.matcher(source);
        boolean found = false;
        while (m.find()) {
            String link = m.group().trim();
            if (link.length() > 8) {
                out.add(link);
                found = true;
            }
        }
        if (found || depth >= MAX_BASE64_DEPTH) {
            return;
        }
        // Подписка целиком в base64 — декодируем и ищем ссылки ещё раз.
        String decoded = decodeBase64Text(source);
        if (decoded != null && !decoded.equals(source) && decoded.contains("://")) {
            collect(decoded, out, depth + 1);
        }
    }

    /**
     * Декодирует base64/base64url, игнорируя пробелы и паддинг.
     * Возвращает null, если строка не похожа на base64.
     */
    static String decodeBase64Text(String input) {
        if (input == null) {
            return null;
        }
        String text = input.trim();
        if (text.isEmpty()) {
            return null;
        }
        StringBuilder clean = new StringBuilder(text.length());
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (Character.isWhitespace(c)) {
                continue;
            }
            if (c == '-') {
                c = '+';
            } else if (c == '_') {
                c = '/';
            }
            if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
                    || (c >= '0' && c <= '9') || c == '+' || c == '/' || c == '=') {
                clean.append(c);
            } else {
                return null;
            }
        }
        int len = clean.length();
        if (len < 8) {
            return null;
        }
        while (len % 4 != 0) {
            clean.append('=');
            len++;
        }
        int firstPad = clean.indexOf("=");
        if (firstPad >= 0) {
            for (int i = firstPad; i < clean.length(); i++) {
                if (clean.charAt(i) != '=') {
                    return null;
                }
            }
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream(len * 3 / 4);
        int buffer = 0;
        int bits = 0;
        for (int i = 0; i < len; i++) {
            char c = clean.charAt(i);
            if (c == '=') {
                break;
            }
            int value = base64Value(c);
            if (value < 0) {
                return null;
            }
            buffer = (buffer << 6) | value;
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                out.write((buffer >> bits) & 0xFF);
            }
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static int base64Value(char c) {
        if (c >= 'A' && c <= 'Z') return c - 'A';
        if (c >= 'a' && c <= 'z') return c - 'a' + 26;
        if (c >= '0' && c <= '9') return c - '0' + 52;
        if (c == '+') return 62;
        if (c == '/') return 63;
        return -1;
    }
}
