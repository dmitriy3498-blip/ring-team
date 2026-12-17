package ru.ringteam.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;

/**
 * JVM-тесты разбора ключей и сборки конфига xray — без Android-устройства.
 * Запуск: tests/run_tests.sh (нужны android.jar и org.json).
 */
public final class ModemEngineTest {

    private static int failed;

    public static void main(String[] args) throws Exception {
        testVlessReality();
        testVlessTlsAlpn();
        testVlessWsHeaders();
        testVlessIpv6();
        testTrojanWebSocket();
        testVmessUrlSafeBase64();
        testVmessTcpHttpHeader();
        testShadowsocksUrlSafeBase64();
        testInvalidRealityRejected();
        testConfigSerializes();
        testLinkExtraction();
        if (failed > 0) {
            System.err.println("FAILED: " + failed);
            System.exit(1);
        }
        System.out.println("ModemEngineTest: OK");
    }

    private static void testVlessReality() throws Exception {
        String link = "vless://11111111-1111-1111-1111-111111111111@example.com:443"
                + "?security=reality&pbk=PUBLIC_KEY&sid=abcd&sni=cdn.example.com"
                + "&fp=chrome&type=tcp&flow=xtls-rprx-vision#node";
        JSONObject outbound = XrayChecker.outboundForKey(link);
        check(outbound != null, "vless reality parsed");
        JSONObject stream = outbound.getJSONObject("streamSettings");
        check("reality".equals(stream.getString("security")), "reality security");
        JSONObject reality = stream.getJSONObject("realitySettings");
        check("PUBLIC_KEY".equals(reality.getString("publicKey")), "reality publicKey");
        check("abcd".equals(reality.getString("shortId")), "reality shortId");
        check("cdn.example.com".equals(reality.getString("serverName")), "reality serverName");
        JSONObject user = outbound.getJSONObject("settings").getJSONArray("vnext")
                .getJSONObject(0).getJSONArray("users").getJSONObject(0);
        check("xtls-rprx-vision".equals(user.getString("flow")), "vless flow");
    }

    private static void testVlessTlsAlpn() throws Exception {
        String link = "vless://11111111-1111-1111-1111-111111111111@example.com:443"
                + "?security=tls&sni=cdn.example.com&alpn=h2,http%2F1.1"
                + "&allowInsecure=1&fp=chrome#node";
        JSONObject outbound = XrayChecker.outboundForKey(link);
        check(outbound != null, "vless tls parsed");
        JSONObject tls = outbound.getJSONObject("streamSettings").getJSONObject("tlsSettings");
        JSONArray alpn = tls.getJSONArray("alpn");
        check(alpn.length() == 2, "alpn has two values");
        check("h2".equals(alpn.getString(0)), "alpn h2");
        check("http/1.1".equals(alpn.getString(1)), "alpn http/1.1");
        check(tls.getBoolean("allowInsecure"), "allowInsecure");
    }

    private static void testVlessWsHeaders() throws Exception {
        String link = "vless://11111111-1111-1111-1111-111111111111@example.com:443"
                + "?security=tls&type=ws&path=%2Fws&host=cdn.example.com#node";
        JSONObject outbound = XrayChecker.outboundForKey(link);
        JSONObject stream = outbound.getJSONObject("streamSettings");
        check("ws".equals(stream.getString("network")), "ws network");
        JSONObject ws = stream.getJSONObject("wsSettings");
        check("/ws".equals(ws.getString("path")), "ws path");
        check("cdn.example.com".equals(
                ws.getJSONObject("headers").getString("Host")), "ws host header");
    }

    private static void testVlessIpv6() throws Exception {
        String link = "vless://11111111-1111-1111-1111-111111111111@[2001:db8::1]:8443"
                + "?security=tls&sni=example.com#node";
        JSONObject outbound = XrayChecker.outboundForKey(link);
        JSONObject vnext = outbound.getJSONObject("settings").getJSONArray("vnext")
                .getJSONObject(0);
        check("2001:db8::1".equals(vnext.getString("address")), "ipv6 address");
        check(vnext.getInt("port") == 8443, "ipv6 port");
    }

    private static void testTrojanWebSocket() throws Exception {
        String link = "trojan://secret@example.com:443?type=ws&path=%2Ft&host=cdn.example.com#node";
        JSONObject outbound = XrayChecker.outboundForKey(link);
        JSONObject stream = outbound.getJSONObject("streamSettings");
        check("ws".equals(stream.getString("network")), "trojan ws");
        check("/t".equals(stream.getJSONObject("wsSettings").getString("path")), "trojan path");
        check("secret".equals(outbound.getJSONObject("settings")
                .getJSONArray("servers").getJSONObject(0).getString("password")), "trojan password");
    }

    private static void testVmessUrlSafeBase64() throws Exception {
        String json = "{\"add\":\"example.com\",\"port\":\"443\","
                + "\"id\":\"11111111-1111-1111-1111-111111111111\","
                + "\"net\":\"ws\",\"path\":\"/ws\",\"host\":\"cdn.example.com\","
                + "\"tls\":\"tls\",\"sni\":\"cdn.example.com\",\"alpn\":\"h2\"}";
        String encoded = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(json.getBytes(StandardCharsets.UTF_8));
        JSONObject outbound = XrayChecker.outboundForKey("vmess://" + encoded);
        check(outbound != null, "vmess url-safe parsed");
        JSONObject stream = outbound.getJSONObject("streamSettings");
        check("ws".equals(stream.getString("network")), "vmess ws");
        check("/ws".equals(stream.getJSONObject("wsSettings").getString("path")), "vmess path");
        check(stream.getJSONObject("tlsSettings").getJSONArray("alpn").length() == 1,
                "vmess alpn");
    }

    private static void testVmessTcpHttpHeader() throws Exception {
        String json = "{\"add\":\"example.com\",\"port\":443,"
                + "\"id\":\"11111111-1111-1111-1111-111111111111\","
                + "\"net\":\"tcp\",\"type\":\"http\",\"path\":\"/video\","
                + "\"host\":\"cdn.example.com\",\"tls\":\"tls\"}";
        String encoded = Base64.getEncoder().encodeToString(json.getBytes(StandardCharsets.UTF_8));
        JSONObject outbound = XrayChecker.outboundForKey("vmess://" + encoded);
        check(outbound != null, "vmess tcp parsed");
        JSONObject stream = outbound.getJSONObject("streamSettings");
        JSONObject header = stream.getJSONObject("tcpSettings").getJSONObject("header");
        check("http".equals(header.getString("type")), "vmess tcp header type");
        check("/video".equals(header.getJSONObject("request")
                .getJSONArray("path").getString(0)), "vmess tcp header path");
        check("cdn.example.com".equals(header.getJSONObject("request")
                .getJSONObject("headers").getJSONArray("Host").getString(0)),
                "vmess tcp header host");
    }

    private static void testShadowsocksUrlSafeBase64() throws Exception {
        String user = Base64.getUrlEncoder().withoutPadding()
                .encodeToString("aes-256-gcm:secret:with:colon".getBytes(StandardCharsets.UTF_8));
        JSONObject outbound = XrayChecker.outboundForKey(
                "ss://" + user + "@example.com:8388#node");
        check(outbound != null, "ss url-safe parsed");
        JSONObject server = outbound.getJSONObject("settings").getJSONArray("servers")
                .getJSONObject(0);
        check("aes-256-gcm".equals(server.getString("method")), "ss method");
        check("secret:with:colon".equals(server.getString("password")), "ss password");
        check(server.getInt("port") == 8388, "ss port");
    }

    private static void testInvalidRealityRejected() {
        JSONObject outbound = XrayChecker.outboundForKey(
                "vless://11111111-1111-1111-1111-111111111111@example.com:443?security=reality");
        check(outbound == null, "reality without publicKey rejected");
    }

    private static void testConfigSerializes() throws Exception {
        JSONObject outbound = XrayChecker.outboundForKey(
                "vless://11111111-1111-1111-1111-111111111111@example.com:443"
                        + "?security=tls&alpn=h2,http%2F1.1#node");
        JSONObject config = XrayChecker.buildConfig(20800, outbound);
        String text = config.toString();
        check(text.contains("\"port\":20800"), "config has socks port");
        check(text.contains("\"outbounds\""), "config has outbounds");
        check(!text.contains("Ljava.lang.String"), "no raw java arrays in json");
    }

    private static void testLinkExtraction() {
        String plain = "vless://a\nvmess://b\nnot a link";
        List<String> links = LinkTools.extractKeys(plain);
        check(links.size() == 2, "plain links extracted");

        String b64 = Base64.getEncoder().encodeToString(
                "vless://one\ntrojan://two\n".getBytes(StandardCharsets.UTF_8));
        check(LinkTools.extractKeys(b64).size() == 2, "base64 subscription extracted");

        String escaped = "<a href=\"vless://a?x=1&amp;y=2\">node</a>";
        check(LinkTools.extractKeys(escaped).get(0).contains("&y=2"), "html escaped query");

        check(LinkTools.decodeBase64Text("not base64!") == null, "invalid base64 ignored");
    }

    private static void check(boolean condition, String message) {
        if (!condition) {
            failed++;
            System.err.println("FAIL: " + message);
        }
    }
}
