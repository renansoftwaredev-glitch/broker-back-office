import { expect, test } from "vitest";
import { parseAppUrl, parsePort, portOf } from "../../../scripts/shared";

// The local addresses a checkout can move (tests/e2e/app-url.ts, the demo login note): unset or empty means the default, anything that
// is not a clean value throws instead of falling back to the port another checkout uses.
test.each([
  [undefined, 4599],
  ["", 4599],
  ["4699", 4699],
  ["1", 1],
  ["65535", 65535],
])("parsePort(%j, 4599) is %s", (raw, port) => {
  expect(parsePort(raw, 4599)).toBe(port);
});

test.each(["0", "65536", "4599x", " 4599", "4599 ", "-1", "4599.0", "1e3", "0x10"])("parsePort(%j) throws and names the variable", (raw) => {
  expect(() => parsePort(raw, 4599, "GHL_MOCK_PORT")).toThrow(`GHL_MOCK_PORT must be a port number from 1 to 65535, not "${raw}"`);
});

test.each([
  [undefined, "http://localhost:3000"],
  ["", "http://localhost:3000"],
  ["http://localhost:3100", "http://localhost:3100"],
  ["http://localhost:3100/", "http://localhost:3100"],
  ["http://127.0.0.1:3100/login", "http://127.0.0.1:3100"],
  ["https://app.example.test", "https://app.example.test"],
])("parseAppUrl(%j) is %s", (raw, url) => {
  expect(parseAppUrl(raw, "http://localhost:3000")).toBe(url);
});

test.each(["localhost:3100", "ftp://localhost:3100", "file:///C:/app", "not a url", "http://", " "])("parseAppUrl(%j) throws", (raw) => {
  expect(() => parseAppUrl(raw, "http://localhost:3000")).toThrow("APP_URL must be an http or https address with a host");
});

test.each([
  ["http://localhost:3000", 3000],
  ["http://localhost:3100", 3100],
  ["http://localhost", 80],
  ["http://localhost:80", 80],
  ["https://app.example.test", 443],
])("portOf(%j) is %s", (url, port) => {
  expect(portOf(url)).toBe(port);
});
