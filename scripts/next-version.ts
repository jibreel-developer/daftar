import pkg from "../package.json";

/** The highest vX.Y.Z tag raised by `bump`, or the package.json version when there is no such tag yet. */
export function nextVersion(first: string, tags: string[], bump: string) {
  if (!["patch", "minor", "major"].includes(bump)) throw new Error(`The release type must be patch, minor or major, not "${bump}".`);
  const released = tags.filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag)).map((tag) => tag.slice(1));
  const latest = released.sort(Bun.semver.order).at(-1);
  if (!latest) return first;
  const [major, minor, patch] = latest.split(".").map(Number) as [number, number, number];
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

if (import.meta.main) {
  const tags = (await Bun.$`git tag --list`.text()).split("\n");
  console.log(nextVersion(pkg.version, tags, process.env.BUMP || "patch"));
}
