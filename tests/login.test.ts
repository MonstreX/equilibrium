import { afterEach, expect, it, vi } from "vitest";
import { takeLoginVariables } from "../src/main/login";
import { t } from "../src/shared/texts";

const tell = vi.fn();
afterEach(() => {
  tell.mockClear();
  vi.unstubAllEnvs();
});

it("takes over what the login shell tells", async () => {
  vi.stubEnv("ADE_FROM_LOGIN", "before");
  await takeLoginVariables(async () => ({ ADE_FROM_LOGIN: "after" }), tell);
  expect(process.env.ADE_FROM_LOGIN).toBe("after");
  expect(tell).not.toHaveBeenCalled();
});

it("tells the user if the login shell is silent, and nothing where there is none to ask", async () => {
  await takeLoginVariables(undefined, tell);
  expect(tell).not.toHaveBeenCalled();
  await takeLoginVariables(async () => ({}), tell);
  expect(tell).toHaveBeenCalledExactlyOnceWith(t().app.loginSilent);
});
