import { expect, test } from "@playwright/test";
import { createServer } from "node:net";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseProxyUrl, openProxyTunnel, httpFetch } = require("../dist-main/http-client.cjs") as typeof import("../desktop/http-client.cts");

test("parseProxyUrl validates supported schemes, ports and rejects garbage", () => {
  expect(parseProxyUrl("")).toBeUndefined();
  expect(parseProxyUrl("http://127.0.0.1:8080")).toMatchObject({ protocol: "http:", host: "127.0.0.1", port: 8080 });
  expect(parseProxyUrl("socks5://user:pw@proxy.example:1080")).toMatchObject({
    protocol: "socks5:", host: "proxy.example", port: 1080, username: "user", password: "pw",
  });
  expect(() => parseProxyUrl("ftp://example.com:21")).toThrow();
  expect(() => parseProxyUrl("http://example.com:99999")).toThrow();
});

test("HTTP CONNECT tunnel connects through proxy and fails closed when unreachable", async () => {
  const received: string[] = [];
  const server = createServer((socket) => {
    socket.once("data", (buf) => {
      received.push(buf.toString("latin1"));
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  try {
    const proxy = parseProxyUrl(`http://127.0.0.1:${addr.port}`)!;
    const sock = await openProxyTunnel(proxy, "example.org", 443);
    sock.destroy();
    expect(received[0]).toContain("CONNECT example.org:443 HTTP/1.1");

    // Local/private targets remain blocked even when proxy is set.
    await expect(httpFetch("https://127.0.0.1/secret", { proxy })).rejects.toThrow();

    // Unreachable proxy must fail closed (never fall back to direct).
    await server.close();
    await expect(httpFetch("https://example.org/", { proxy, signal: AbortSignal.timeout(1500) })).rejects.toThrow();
  } finally {
    server.close();
  }
});

test("SOCKS5 tunnel sends DOMAINNAME (ATYP=0x03) for zero DNS leak", async () => {
  let reqBytes = Buffer.alloc(0);
  const server = createServer((socket) => {
    socket.once("data", (greeting) => {
      expect(greeting[0]).toBe(0x05);
      socket.write(Buffer.from([0x05, 0x00]));
      socket.once("data", (connectReq) => {
        reqBytes = Buffer.from(connectReq);
        socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  try {
    const proxy = parseProxyUrl(`socks5://127.0.0.1:${addr.port}`)!;
    const sock = await openProxyTunnel(proxy, "matrix.example.org", 443);
    sock.destroy();
    expect(reqBytes[0]).toBe(0x05);
    expect(reqBytes[1]).toBe(0x01);
    expect(reqBytes[3]).toBe(0x03); // DOMAINNAME — remote DNS
    const hostLen = reqBytes[4];
    expect(reqBytes.subarray(5, 5 + hostLen).toString("utf8")).toBe("matrix.example.org");
    expect(reqBytes.readUInt16BE(5 + hostLen)).toBe(443);
  } finally {
    server.close();
  }
});
