import { expect, test } from "bun:test";
import { nextVersion } from "./next-version.ts";

test("raises the highest released version by the chosen step", () => {
  const next = (bump: string) => nextVersion("0.0.1", ["v0.1.4", "v0.1.3"], bump);
  expect([next("patch"), next("minor"), next("major")]).toEqual(["0.1.5", "0.2.0", "1.0.0"]);
  expect(nextVersion("0.0.1", ["v0.0.10", "v0.0.9"], "patch")).toBe("0.0.11"); // As numbers, not as text.
  expect(nextVersion("5.0.0", ["v0.1.4"], "patch")).toBe("0.1.5"); // package.json counts only for the first release.
});

test("the first release is the package.json version, whatever the step", () => {
  for (const bump of ["patch", "minor", "major"]) expect(nextVersion("0.0.1", ["", "nightly", "v2", "v1.0.0-beta"], bump)).toBe("0.0.1");
});

test("any other step is refused, also for the first release", () => {
  for (const bump of ["", "Patch", "1.2.3", "patch; ls"]) expect(() => nextVersion("0.0.1", [], bump)).toThrow("patch, minor or major");
});
