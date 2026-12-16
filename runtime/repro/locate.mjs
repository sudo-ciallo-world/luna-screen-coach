// Panel location in PHYSICAL desktop pixels, derived from the desktop window list
// (DIP) + the screenshot's virtual-desktop origin. No DPI guesswork.
import { execFileSync, execSync } from "node:child_process";
const out = execFileSync("powershell", ["-NoProfile","-ExecutionPolicy","Bypass","-File","runtime/repro/coach-win.ps1","-Action","shot","-Out",process.argv[2]],{encoding:"utf8"});
console.log(out.trim());
