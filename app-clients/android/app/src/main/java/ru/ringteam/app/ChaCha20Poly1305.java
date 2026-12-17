package ru.ringteam.app;

/**
 * ChaCha20-Poly1305 (RFC 8439) — чистая Java, работает на любом API
 * (в Android Cipher "ChaCha20-Poly1305" появился только с API 28, а
 * минимум приложения — 24).
 *
 * Формат совпадает с cryptography.ChaCha20Poly1305 из Python:
 * encrypt() возвращает ciphertext||tag.
 */
public final class ChaCha20Poly1305 {

    private static final int[] SIGMA = {
            0x61707865, 0x3320646e, 0x79622d32, 0x6b206574 // "expand 32-byte k"
    };

    private ChaCha20Poly1305() {
    }

    // ── ChaCha20 ────────────────────────────────────────────────────────

    private static int rotl(int v, int c) {
        return (v << c) | (v >>> (32 - c));
    }

    private static void quarterRound(int[] x, int a, int b, int c, int d) {
        x[a] += x[b];
        x[d] = rotl(x[d] ^ x[a], 16);
        x[c] += x[d];
        x[b] = rotl(x[b] ^ x[c], 12);
        x[a] += x[b];
        x[d] = rotl(x[d] ^ x[a], 8);
        x[c] += x[d];
        x[b] = rotl(x[b] ^ x[c], 7);
    }

    private static int[] chachaBlock(int[] keyWords, long counter, int[] nonceWords) {
        int[] state = new int[16];
        int[] out = new int[16];
        System.arraycopy(SIGMA, 0, state, 0, 4);
        System.arraycopy(keyWords, 0, state, 4, 8);
        // RFC 8439: state[12] — счётчик (32 бита), state[13..15] — nonce (12 байт)
        state[12] = (int) counter;
        state[13] = nonceWords[0];
        state[14] = nonceWords[1];
        state[15] = nonceWords[2];
        System.arraycopy(state, 0, out, 0, 16);
        for (int i = 0; i < 10; i++) {
            quarterRound(out, 0, 4, 8, 12);
            quarterRound(out, 1, 5, 9, 13);
            quarterRound(out, 2, 6, 10, 14);
            quarterRound(out, 3, 7, 11, 15);
            quarterRound(out, 0, 5, 10, 15);
            quarterRound(out, 1, 6, 11, 12);
            quarterRound(out, 2, 7, 8, 13);
            quarterRound(out, 3, 4, 9, 14);
        }
        for (int i = 0; i < 16; i++) {
            out[i] += state[i];
        }
        return out;
    }

    private static int[] keyWords(byte[] key) {
        int[] kw = new int[8];
        for (int i = 0; i < 8; i++) {
            kw[i] = readLe32(key, i * 4);
        }
        return kw;
    }

    private static int[] nonceWords(byte[] nonce) {
        return new int[]{
                readLe32(nonce, 0), readLe32(nonce, 4), readLe32(nonce, 8)
        };
    }

    private static int readLe32(byte[] b, int off) {
        return (b[off] & 0xFF)
                | ((b[off + 1] & 0xFF) << 8)
                | ((b[off + 2] & 0xFF) << 16)
                | ((b[off + 3] & 0xFF) << 24);
    }

    private static void writeLe32(byte[] b, int off, int v) {
        b[off] = (byte) v;
        b[off + 1] = (byte) (v >>> 8);
        b[off + 2] = (byte) (v >>> 16);
        b[off + 3] = (byte) (v >>> 24);
    }

    /** XOR данных потоком ChaCha20 с начального счётчика. */
    private static void chachaXor(int[] keyWords, long counter, int[] nonceWords,
                                  byte[] data, int off, int len) {
        int done = 0;
        long ctr = counter;
        byte[] ks = new byte[64];
        while (done < len) {
            int[] block = chachaBlock(keyWords, ctr, nonceWords);
            for (int i = 0; i < 16; i++) {
                writeLe32(ks, i * 4, block[i]);
            }
            int n = Math.min(64, len - done);
            for (int i = 0; i < n; i++) {
                data[off + done + i] ^= ks[i];
            }
            done += n;
            ctr++;
        }
    }

    // ── Poly1305 (схема poly1305-donna, 26-битные конечности) ──────────

    private static final class PolyState {
        long r0, r1, r2, r3, r4;
        long s1, s2, s3, s4;
        long h0, h1, h2, h3, h4;
    }

    private static PolyState polyInit(byte[] oneTimeKey) {
        PolyState st = new PolyState();
        long t0 = readLe32(oneTimeKey, 0) & 0xFFFFFFFFL;
        long t1 = readLe32(oneTimeKey, 4) & 0xFFFFFFFFL;
        long t2 = readLe32(oneTimeKey, 8) & 0xFFFFFFFFL;
        long t3 = readLe32(oneTimeKey, 12) & 0xFFFFFFFFL;

        st.r0 = t0 & 0x3FFFFFF;
        st.r1 = ((t0 >>> 26) | (t1 << 6)) & 0x3FFFF03;
        st.r2 = ((t1 >>> 20) | (t2 << 12)) & 0x3FFC0FF;
        // клэмп r: 0x0ffffffc0ffffffc0ffffffc0fffffff, уже сведён к маскам конечностей
        st.r3 = ((t2 >>> 14) | (t3 << 18)) & 0x3F03FFF;
        st.r4 = (t3 >>> 8) & 0x0FFFFF;

        st.s1 = st.r1 * 5;
        st.s2 = st.r2 * 5;
        st.s3 = st.r3 * 5;
        st.s4 = st.r4 * 5;
        return st;
    }

    /** Добавляет 16-байтовый блок и умножает h на r. */
    private void polyBlock(PolyState st, byte[] m, int off, boolean withHibit) {
        long t0 = readLe32(m, off) & 0xFFFFFFFFL;
        long t1 = readLe32(m, off + 4) & 0xFFFFFFFFL;
        long t2 = readLe32(m, off + 8) & 0xFFFFFFFFL;
        long t3 = readLe32(m, off + 12) & 0xFFFFFFFFL;

        st.h0 += t0 & 0x3FFFFFF;
        st.h1 += ((t0 >>> 26) | (t1 << 6)) & 0x3FFFFFF;
        st.h2 += ((t1 >>> 20) | (t2 << 12)) & 0x3FFFFFF;
        st.h3 += ((t2 >>> 14) | (t3 << 18)) & 0x3FFFFFF;
        st.h4 += ((t3 >>> 8) & 0xFFFFFF) + (withHibit ? (1L << 24) : 0L);

        long d0 = st.h0 * st.r0 + st.h1 * st.s4 + st.h2 * st.s3 + st.h3 * st.s2 + st.h4 * st.s1;
        long d1 = st.h0 * st.r1 + st.h1 * st.r0 + st.h2 * st.s4 + st.h3 * st.s3 + st.h4 * st.s2;
        long d2 = st.h0 * st.r2 + st.h1 * st.r1 + st.h2 * st.r0 + st.h3 * st.s4 + st.h4 * st.s3;
        long d3 = st.h0 * st.r3 + st.h1 * st.r2 + st.h2 * st.r1 + st.h3 * st.r0 + st.h4 * st.s4;
        long d4 = st.h0 * st.r4 + st.h1 * st.r3 + st.h2 * st.r2 + st.h3 * st.r1 + st.h4 * st.r0;

        long c = d0 >>> 26;
        st.h0 = d0 & 0x3FFFFFF;
        d1 += c;
        c = d1 >>> 26;
        st.h1 = d1 & 0x3FFFFFF;
        d2 += c;
        c = d2 >>> 26;
        st.h2 = d2 & 0x3FFFFFF;
        d3 += c;
        c = d3 >>> 26;
        st.h3 = d3 & 0x3FFFFFF;
        d4 += c;
        c = d4 >>> 26;
        st.h4 = d4 & 0x3FFFFFF;
        st.h0 += c * 5;
        c = st.h0 >>> 26;
        st.h0 &= 0x3FFFFFF;
        st.h1 += c;
    }

    /**
     * MAC-данные AEAD (RFC 8439 §2.5): AAD || pad16 || шифртекст || pad16 ||
     * le64(len(AAD)) || le64(len(CT)). Все блоки кратны 16 — каждый
     * обрабатывается как полный (с битом 2^128).
     */
    private static byte[] macData(byte[] aad, byte[] ct) {
        int aadLen = aad == null ? 0 : aad.length;
        int ctLen = ct == null ? 0 : ct.length;
        int padA = (16 - (aadLen % 16)) % 16;
        int padC = (16 - (ctLen % 16)) % 16;
        byte[] data = new byte[aadLen + padA + ctLen + padC + 16];
        int pos = 0;
        if (aadLen > 0) {
            System.arraycopy(aad, 0, data, pos, aadLen);
            pos += aadLen;
        }
        pos += padA;
        if (ctLen > 0) {
            System.arraycopy(ct, 0, data, pos, ctLen);
            pos += ctLen;
        }
        pos += padC;
        writeLe32(data, pos, aadLen);
        writeLe32(data, pos + 4, 0);
        writeLe32(data, pos + 8, ctLen);
        writeLe32(data, pos + 12, 0);
        return data;
    }

    private byte[] mac;
    private PolyState st;

    private byte[] computeTag(byte[] oneTimeKey, byte[] aad, byte[] ct) {
        st = polyInit(oneTimeKey);
        byte[] data = macData(aad, ct);
        for (int pos = 0; pos < data.length; pos += 16) {
            polyBlock(st, data, pos, true);
        }
        byte[] pad = new byte[16];
        System.arraycopy(oneTimeKey, 16, pad, 0, 16);
        return polyFinish(st, pad);
    }

    private byte[] polyFinish(PolyState st, byte[] pad) {
        // fully carry h
        long c = st.h1 >>> 26;
        st.h1 &= 0x3FFFFFF;
        st.h2 += c;
        c = st.h2 >>> 26;
        st.h2 &= 0x3FFFFFF;
        st.h3 += c;
        c = st.h3 >>> 26;
        st.h3 &= 0x3FFFFFF;
        st.h4 += c;
        c = st.h4 >>> 26;
        st.h4 &= 0x3FFFFFF;
        st.h0 += c * 5;
        c = st.h0 >>> 26;
        st.h0 &= 0x3FFFFFF;
        st.h1 += c;

        // g = h + p; выбираем g, если h >= p
        long g0 = st.h0 + 5;
        c = g0 >>> 26;
        g0 &= 0x3FFFFFF;
        long g1 = st.h1 + c;
        c = g1 >>> 26;
        g1 &= 0x3FFFFFF;
        long g2 = st.h2 + c;
        c = g2 >>> 26;
        g2 &= 0x3FFFFFF;
        long g3 = st.h3 + c;
        c = g3 >>> 26;
        g3 &= 0x3FFFFFF;
        long g4 = st.h4 + c - (1L << 26);

        long mask = (g4 >>> 63) - 1; // -1, если g4 >= 0 (h >= p)
        long keep = ~mask;
        long h0 = (st.h0 & keep) | (g0 & mask);
        long h1 = (st.h1 & keep) | (g1 & mask);
        long h2 = (st.h2 & keep) | (g2 & mask);
        long h3 = (st.h3 & keep) | (g3 & mask);
        long h4 = (st.h4 & keep) | (g4 & mask);

        // упаковка в 128 бит (32-битные слова, как в donna-32)
        long w0 = (h0 | (h1 << 26)) & 0xFFFFFFFFL;
        long w1 = ((h1 >>> 6) | (h2 << 20)) & 0xFFFFFFFFL;
        long w2 = ((h2 >>> 12) | (h3 << 14)) & 0xFFFFFFFFL;
        long w3 = ((h3 >>> 18) | (h4 << 8)) & 0xFFFFFFFFL;

        // mac = (h + pad) mod 2^128
        long f = w0 + (readLe32(pad, 0) & 0xFFFFFFFFL);
        w0 = f & 0xFFFFFFFFL;
        f = (f >>> 32) + w1 + (readLe32(pad, 4) & 0xFFFFFFFFL);
        w1 = f & 0xFFFFFFFFL;
        f = (f >>> 32) + w2 + (readLe32(pad, 8) & 0xFFFFFFFFL);
        w2 = f & 0xFFFFFFFFL;
        f = (f >>> 32) + w3 + (readLe32(pad, 12) & 0xFFFFFFFFL);
        w3 = f & 0xFFFFFFFFL;

        byte[] mac = new byte[16];
        writeLe32(mac, 0, (int) w0);
        writeLe32(mac, 4, (int) w1);
        writeLe32(mac, 8, (int) w2);
        writeLe32(mac, 12, (int) w3);
        return mac;
    }


    private static byte[] polyKey(byte[] key, byte[] nonce) {
        int[] kw = keyWords(key);
        int[] nw = nonceWords(nonce);
        int[] block = chachaBlock(kw, 0, nw);
        byte[] out = new byte[32];
        for (int i = 0; i < 8; i++) {
            writeLe32(out, i * 4, block[i]);
        }
        return out;
    }

    /** Шифрует: возвращает ciphertext||tag. */
    public static byte[] encrypt(byte[] key, byte[] nonce, byte[] aad, byte[] plaintext) {
        int[] kw = keyWords(key);
        int[] nw = nonceWords(nonce);
        byte[] otk = polyKey(key, nonce);
        byte[] ct = new byte[plaintext.length];
        System.arraycopy(plaintext, 0, ct, 0, plaintext.length);
        if (ct.length > 0) {
            chachaXor(kw, 1, nw, ct, 0, ct.length);
        }
        byte[] tag = new ChaCha20Poly1305().computeTag(otk, aad, ct);
        byte[] result = new byte[ct.length + 16];
        System.arraycopy(ct, 0, result, 0, ct.length);
        System.arraycopy(tag, 0, result, ct.length, 16);
        return result;
    }

    /** Расшифровывает; IllegalArgumentException при несовпадении тега. */
    public static byte[] decrypt(byte[] key, byte[] nonce, byte[] aad, byte[] ctTag) {
        if (ctTag.length < 16) {
            throw new IllegalArgumentException("ciphertext too short");
        }
        int ctLen = ctTag.length - 16;
        byte[] ct = new byte[ctLen];
        System.arraycopy(ctTag, 0, ct, 0, ctLen);
        byte[] tag = new byte[16];
        System.arraycopy(ctTag, ctLen, tag, 0, 16);

        int[] kw = keyWords(key);
        int[] nw = nonceWords(nonce);
        byte[] otk = polyKey(key, nonce);
        byte[] calc = new ChaCha20Poly1305().computeTag(otk, aad, ct);
        if (!constantTimeEquals(calc, tag)) {
            throw new IllegalArgumentException("tag mismatch");
        }
        byte[] pt = new byte[ctLen];
        System.arraycopy(ct, 0, pt, 0, ctLen);
        if (ctLen > 0) {
            chachaXor(kw, 1, nw, pt, 0, ctLen);
        }
        return pt;
    }

    private static boolean constantTimeEquals(byte[] a, byte[] b) {
        int diff = a.length ^ b.length;
        for (int i = 0; i < a.length && i < b.length; i++) {
            diff |= (a[i] ^ b[i]);
        }
        return diff == 0;
    }
}
