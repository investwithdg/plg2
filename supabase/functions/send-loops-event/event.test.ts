import { assertEquals } from "../_shared/testAssert.ts";
import { verifiedEvent } from "./event.ts";

Deno.test("recipient and event must match verified identity and client allowlist", () => {
  const email = "user@example.com";
  const event = { email, eventName: "generation_created", properties: { property_type: "sfr" } };
  assertEquals(verifiedEvent(event, undefined).ok, false);
  assertEquals(verifiedEvent(event, "another@example.com").ok, false);
  assertEquals(verifiedEvent({ ...event, eventName: "upgraded" }, email).ok, false);
  for (const properties of [
    { email: "another@example.com" },
    { eventName: "upgraded" },
    { userId: "other" },
  ]) {
    assertEquals(verifiedEvent({ ...event, properties }, email).ok, false);
  }
  assertEquals(verifiedEvent(event, email), {
    ok: true,
    payload: { email, eventName: event.eventName, eventProperties: event.properties },
  });
});
