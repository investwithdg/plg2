import { z } from "npm:zod@4.6.7";

const bodySchema = z.object({
  email: z.string().email().max(320),
  eventName: z.enum(["generation_created", "limit_reached"]),
  properties: z
    .object({
      property_type: z.string().max(100).optional(),
      reason: z.enum(["pro_required", "free_limit_exceeded"]).optional(),
    })
    .strict()
    .optional(),
});

export function verifiedEvent(raw: unknown, callerEmail: string | undefined) {
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, status: 400 } as const;
  const { email, eventName, properties } = parsed.data;
  if (!callerEmail || email.toLowerCase() !== callerEmail.toLowerCase()) {
    return { ok: false, status: 403 } as const;
  }
  return {
    ok: true,
    payload: { email: callerEmail, eventName, eventProperties: properties },
  } as const;
}
