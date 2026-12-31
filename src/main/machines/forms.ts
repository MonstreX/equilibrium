import { isAgent, type ProviderId } from "@shared/agents";
import { z } from "zod";

/** Parts of what a server may say. It is trusted less than the own core, and the page draws what is in there. */

export const id = z.string().min(1).max(100);
export const text = z.string().max(1000);
export const path = z.string().max(8192);
export const color = z.string().regex(/^#[0-9a-f]{6}$/i);
/** No date can be made of a larger one, and the page would fail with it. */
export const moment = z.number().min(-8.64e15).max(8.64e15);
/** An agent the user has added since may not be known there or here yet. */
export const provider = z.custom<ProviderId>(
  (one) => typeof one === "string" && (isAgent(one) || /^own:[\w-]{1,80}$/.test(one)),
);

/** Those of a list that are as they should be: one of a newer kind takes nothing else with it. */
export const good = <T>(schema: z.ZodType<T>, list: unknown[]): T[] =>
  list.flatMap((one) => {
    const parsed = schema.safeParse(one);
    return parsed.success ? [parsed.data] : [];
  });
export const listOf = <T>(schema: z.ZodType<T>) => z.array(z.unknown()).transform((list) => good(schema, list));
