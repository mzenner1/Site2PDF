// Runs before the app starts. Plain JavaScript without imports of packages, so that any Node can run it.
import { readFileSync } from "node:fs";

const wanted = Number(readFileSync(new URL("../.nvmrc", import.meta.url), "utf8"));
const current = Number(process.versions.node.split(".")[0]);
if (current < wanted) {
  console.error(`
Site to PDF needs Node.js ${wanted} or newer, but this terminal uses ${process.versions.node}.

  With nvm, run:  nvm use
  If that says the version is not installed, run:  nvm install
  If nvm is not found, open a new terminal, or run:  source ~/.nvm/nvm.sh

Then try again.
`);
  process.exit(1);
}
