const { app, BrowserWindow, ipcMain, shell, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const https = require("https");
const { execFile, spawn } = require("child_process");

const GITHUB_API = "https://api.github.com/repos/Doze-off/ProjectInfinity-X_gsi/releases/latest";
const DOWNLOADS_DIR = path.join(app.getPath("userData"), "downloads");

function getPatchesDir() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "patches", "nx709j");
  }
  return path.join(__dirname, "assets", "patches", "nx709j");
}

function buildEnv() {
  const sep = process.platform === "win32" ? ";" : ":";
  const extra = [];
  if (process.platform === "darwin") {
    extra.push(
      path.join(process.env.HOME || "", "Library/Android/sdk/platform-tools"),
      path.join(process.env.HOME || "", ".local/bin"),
      "/opt/homebrew/opt/e2fsprogs/sbin",
      "/opt/homebrew/bin",
      "/usr/local/bin"
    );
  } else if (process.platform === "win32") {
    extra.push(
      path.join(process.env.LOCALAPPDATA || "", "Android", "Sdk", "platform-tools"),
      "C:\\platform-tools",
      "C:\\Program Files\\7-Zip"
    );
  } else {
    extra.push(
      path.join(process.env.HOME || "", "Android/Sdk/platform-tools"),
      "/usr/local/bin",
      "/usr/sbin"
    );
  }
  return { ...process.env, PATH: [...extra, process.env.PATH || ""].join(sep) };
}

const ENV = buildEnv();

function execAsync(cmd, args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { env: ENV, timeout, shell: process.platform === "win32" }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === "number" ? err.code : 1) : 0,
        out: `${stdout || ""}${stderr || ""}`.trim(),
      });
    });
  });
}

function httpsGetJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "InfinityX-GSI-Toolkit" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(httpsGetJson(res.headers.location));
      }
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(new Error(`Invalid JSON (${res.statusCode})`));
        }
      });
    });
    req.on("error", reject);
  });
}

function downloadFile(url, dest, expectedSize, onPct) {
  return new Promise((resolve, reject) => {
    const go = (targetUrl) => {
      const req = https.get(targetUrl, { headers: { "User-Agent": "InfinityX-GSI-Toolkit" } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return go(res.headers.location);
        }
        if (res.statusCode !== 200) {
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        const total = Number(res.headers["content-length"] || expectedSize || 1);
        let received = 0;
        const file = fs.createWriteStream(dest);
        res.on("data", (chunk) => {
          received += chunk.length;
          onPct(received, total);
        });
        res.pipe(file);
        file.on("finish", () => file.close(() => resolve()));
        file.on("error", (err) => reject(err));
      });
      req.on("error", reject);
    };
    go(url);
  });
}

let mainWindow = null;
function sendLog(tag, message) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("log-event", { tag, message });
  }
}
function sendProgress(status, pct) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("progress-event", { status, pct });
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 920,
    height: 720,
    minWidth: 780,
    minHeight: 620,
    title: "Infinity-X GSI Toolkit",
    icon: path.join(__dirname, "assets", "icon.png"),
    backgroundColor: "#0f1117",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
}

app.whenReady().then(() => {
  if (process.platform === "darwin" && app.dock) {
    app.dock.setIcon(path.join(__dirname, "assets", "icon.png"));
  }
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("fetch-release", async () => {
  const data = await httpsGetJson(GITHUB_API);
  const assets = {};
  for (const a of data.assets || []) {
    if (a.name && a.name.endsWith(".img.xz")) {
      const key = a.name.includes("VANILLA") ? "VANILLA" : "GAPPS";
      assets[key] = { name: a.name, url: a.browser_download_url, size: a.size || 0 };
    }
  }
  return { tag: data.tag_name || "?", published: data.published_at || "", assets };
});

ipcMain.handle("detect-device", async () => {
  const fb = await execAsync("fastboot", ["devices"], 5000);
  if (fb.code === 0 && fb.out) {
    for (const line of fb.out.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && parts[1] === "fastboot") {
        const serial = parts[0];
        const sl = await execAsync("fastboot", ["-s", serial, "getvar", "current-slot"], 5000);
        const slot = sl.out.includes("current-slot: b") ? "b" : "a";
        return {
          mode: "fastboot",
          serial,
          slot,
          model: "-",
          codename: "-",
          version: "-",
          build: "-",
          variant: null,
          caps: { root: false, magisk: null, modules: [], fan: false, triggers: false, integrityBox: false, pifork: false },
        };
      }
    }
  }

  const adb = await execAsync("adb", ["devices"], 5000);
  if (adb.code === 0 && adb.out) {
    let usb = null;
    let any = null;
    for (const line of adb.out.split(/\r?\n/).slice(1)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && parts[1] === "device") {
        if (!any) any = parts[0];
        if (!parts[0].includes(":") && !parts[0].includes("._adb")) usb = parts[0];
      }
    }
    const serial = usb || any;
    if (serial) {
      const probeCmd = [
        'echo "MODEL=$(getprop ro.product.vendor.model)"',
        'echo "DEV=$(getprop ro.product.vendor.device)"',
        'echo "VER=$(getprop ro.infinity.version)"',
        'echo "BLD=$(getprop ro.infinity.build.version)"',
        'echo "SLOT=$(getprop ro.boot.slot_suffix)"',
        'echo "GMS=$(pm list packages com.google.android.gms 2>/dev/null)"',
        'echo "SOC=$(getprop ro.soc.model)"',
        'echo "BAT=$(dumpsys battery 2>/dev/null | awk -F: \'/level|temperature|status/{gsub(/ /,"",$2); printf "%s:",$2}\')"',
        'su -c \'echo "ROOT=1"; echo "MAGISK=$(magisk -v 2>/dev/null)"; echo "MODS=$(ls /data/adb/modules 2>/dev/null | tr "\\n" " ")"; echo "IBOX=$( [ -f /data/adb/modules/integrity-box/action.sh ] && echo 1 || echo 0 )"; echo "PIF=$( [ -f /data/adb/modules/playintegrityfix/action.sh ] && echo 1 || echo 0 )"; echo "FAN=$( [ -e /sys/kernel/fan/fan_enable ] && echo 1 || echo 0 )"; echo "TRIG=$( [ -e /sys/class/leds/sar0/mode_operation ] && echo 1 || echo 0 )"; echo "FAN_STATE=$(cat /sys/kernel/fan/fan_enable 2>/dev/null):$(cat /sys/kernel/fan/fan_speed_level 2>/dev/null)"; echo "TRIG_STATE=$(cat /sys/class/leds/sar0/mode_operation 2>/dev/null | head -n1)"\' 2>/dev/null || echo "ROOT=0"',
      ].join("; ");
      const res = await execAsync("adb", ["-s", serial, "shell", probeCmd], 8000);
      const kv = {};
      for (const l of res.out.split(/\r?\n/)) {
        const idx = l.indexOf("=");
        if (idx > 0) kv[l.slice(0, idx).trim()] = l.slice(idx + 1).trim();
      }
      const modules = (kv.MODS || "").split(/\s+/).filter(Boolean);
      const slot = (kv.SLOT || "").includes("b") ? "b" : "a";
      return {
        mode: usb ? "adb_usb" : "adb_wifi",
        serial,
        slot,
        model: kv.MODEL || "-",
        codename: kv.DEV || "-",
        version: kv.VER || "-",
        build: kv.BLD || "-",
        variant: (kv.GMS || "").includes("package:com.google.android.gms") ? "GAPPS" : "VANILLA",
        caps: {
          root: kv.ROOT === "1",
          magisk: kv.MAGISK || null,
          modules,
          soc: kv.SOC || "",
          battery: kv.BAT || "",
          fan: kv.FAN === "1",
          fanState: kv.FAN_STATE || "",
          triggers: kv.TRIG === "1",
          trigState: kv.TRIG_STATE || "",
          integrityBox: kv.IBOX === "1",
          pifork: kv.PIF === "1",
        },
      };
    }
  }
  return {
    mode: "disconnected",
    serial: null,
    slot: "a",
    model: "-",
    codename: "-",
    version: "-",
    build: "-",
    variant: null,
    caps: { root: false, magisk: null, modules: [], fan: false, triggers: false, integrityBox: false, pifork: false },
  };
});

ipcMain.handle("refresh-integrity", async (_e, serial) => {
  sendLog("STEP", "Refreshing Play Integrity / Keybox...");
  sendProgress("Refreshing Play Integrity...", 40);
  const cmd =
    "su -c 'if [ -f /data/adb/modules/integrity-box/action.sh ]; then sh /data/adb/modules/integrity-box/action.sh; elif [ -f /data/adb/modules/playintegrityfix/action.sh ]; then sh /data/adb/modules/playintegrityfix/action.sh; else echo NO_PI_MODULE; fi; killall com.google.android.gms.unstable com.android.vending 2>/dev/null || true'";
  const res = await execAsync("adb", ["-s", serial, "shell", cmd], 60000);
  for (const line of res.out.split(/\r?\n/)) {
    if (line.trim()) sendLog("INFO", line);
  }
  if (res.out.includes("NO_PI_MODULE")) {
    sendProgress("Ready", 0);
    return { ok: false, error: "Neither Integrity-Box nor PlayIntegrityFork is installed." };
  }
  sendProgress("Done", 100);
  sendLog("OK", "Play Integrity / Keybox refreshed and GMS restarted.");
  return { ok: res.code === 0 };
});

ipcMain.handle("fan-control", async (_e, { serial, on }) => {
  const cmd = on
    ? "su -c 'echo 5 > /sys/kernel/fan/fan_speed_level; echo 1 > /sys/kernel/fan/fan_enable'"
    : "su -c 'echo 0 > /sys/kernel/fan/fan_speed_level; echo 0 > /sys/kernel/fan/fan_enable'";
  const res = await execAsync("adb", ["-s", serial, "shell", cmd], 5000);
  sendLog(res.code === 0 ? "OK" : "ERR", on ? "Cooling fan turned ON (level 5)" : "Cooling fan turned OFF");
  return { ok: res.code === 0 };
});

ipcMain.handle("enable-triggers", async (_e, serial) => {
  const cmd = "su -c 'echo 1 > /sys/class/leds/sar0/mode_operation; echo 1 > /sys/class/leds/sar1/mode_operation'";
  const res = await execAsync("adb", ["-s", serial, "shell", cmd], 5000);
  sendLog(res.code === 0 ? "OK" : "ERR", "Shoulder triggers (sar0/sar1) set to active mode.");
  return { ok: res.code === 0 };
});

ipcMain.handle("reboot-device", async (_e, { mode, serial, target }) => {
  if (mode === "fastboot") {
    const args = target ? ["-s", serial, `reboot-${target}`] : ["-s", serial, "reboot"];
    await execAsync("fastboot", args, 10000);
  } else {
    const args = target ? ["-s", serial, "reboot", target] : ["-s", serial, "reboot"];
    await execAsync("adb", args, 10000);
  }
  sendLog("STEP", `Rebooting to ${target || "system"}...`);
  return { ok: true };
});

ipcMain.handle("open-downloads", async () => {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
  await shell.openPath(DOWNLOADS_DIR);
});

ipcMain.handle("pick-boot-image", async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: "Select Stock boot.img / init_boot.img",
    filters: [{ name: "Boot Image", extensions: ["img"] }],
    properties: ["openFile"],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle("install-magisk", async (_e, { serial, bootImgPath, slot, partition }) => {
  try {
    fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
    sendLog("STEP", "Fetching latest Magisk release from GitHub...");
    sendProgress("Checking Magisk release...", 10);
    const rel = await httpsGetJson("https://api.github.com/repos/topjohnwu/Magisk/releases/latest");
    const apkAsset = (rel.assets || []).find((a) => a.name && a.name.startsWith("Magisk-") && a.name.endsWith(".apk"));
    if (!apkAsset) throw new Error("Magisk APK not found in latest release.");

    const apkPath = path.join(DOWNLOADS_DIR, apkAsset.name);
    if (!fs.existsSync(apkPath) || fs.statSync(apkPath).size !== apkAsset.size) {
      sendLog("STEP", `Downloading ${apkAsset.name}...`);
      sendProgress(`Downloading ${apkAsset.name}...`, 20);
      await downloadFile(apkAsset.browser_download_url, apkPath, apkAsset.size, (cur, total) => {
        sendProgress(`Downloading Magisk: ${Math.floor((cur * 100) / total)}%`, 20 + Math.floor((cur * 20) / total));
      });
    }

    sendLog("STEP", `Installing ${apkAsset.name} on device...`);
    sendProgress("Installing Magisk APK...", 45);
    const inst = await execAsync("adb", ["-s", serial, "install", "-r", apkPath], 60000);
    if (inst.code !== 0) throw new Error(`APK install failed: ${inst.out}`);

    if (!bootImgPath) {
      sendProgress("Done", 100);
      sendLog("OK", `${apkAsset.name} installed. Open Magisk app to complete Direct Install.`);
      return { ok: true, mode: "apk_only", tag: rel.tag_name };
    }

    const remoteBoot = "/sdcard/Download/stock_boot_to_patch.img";
    sendLog("STEP", `Pushing ${path.basename(bootImgPath)} to ${remoteBoot}...`);
    sendProgress("Pushing boot image...", 55);
    const pushRes = await execAsync("adb", ["-s", serial, "push", bootImgPath, remoteBoot], 60000);
    if (pushRes.code !== 0) throw new Error(`Push failed: ${pushRes.out}`);

    await execAsync("adb", ["-s", serial, "shell", "rm -f /sdcard/Download/magisk_patched*.img"], 5000);
    await execAsync("adb", ["-s", serial, "shell", "am start -n com.topjohnwu.magisk/.ui.MainActivity"], 5000);
    sendLog("WARN", "In Magisk app: tap Install -> Select and Patch a File -> Download/stock_boot_to_patch.img -> LET'S GO.");
    sendProgress("Waiting for patched image in Magisk...", 65);

    let patchedRemote = null;
    for (let i = 0; i < 60; i++) {
      const ls = await execAsync("adb", ["-s", serial, "shell", "ls -t /sdcard/Download/magisk_patched*.img 2>/dev/null | head -n 1"], 5000);
      if (ls.out && ls.out.includes("magisk_patched")) {
        // Wait 2s to make sure Magisk finished writing
        await new Promise((r) => setTimeout(r, 2000));
        patchedRemote = ls.out.trim();
        break;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (!patchedRemote) throw new Error("Timed out waiting for Magisk patched image in /sdcard/Download/.");

    const localPatched = path.join(DOWNLOADS_DIR, "magisk_patched_boot.img");
    sendLog("STEP", `Pulling ${patchedRemote}...`);
    sendProgress("Pulling patched boot...", 80);
    const pullRes = await execAsync("adb", ["-s", serial, "pull", patchedRemote, localPatched], 60000);
    if (pullRes.code !== 0) throw new Error(`Pull failed: ${pullRes.out}`);

    sendLog("STEP", "Rebooting to bootloader...");
    sendProgress("Rebooting to bootloader...", 85);
    await execAsync("adb", ["-s", serial, "reboot", "bootloader"], 10000);

    let fbSerial = null;
    for (let i = 0; i < 45; i++) {
      const fb = await execAsync("fastboot", ["devices"], 5000);
      for (const line of fb.out.split(/\r?\n/)) {
        const p = line.trim().split(/\s+/);
        if (p.length >= 2 && p[1] === "fastboot") { fbSerial = p[0]; break; }
      }
      if (fbSerial) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (!fbSerial) throw new Error("Bootloader fastboot device not found.");

    const targetPart = `${partition || "boot"}_${slot || "a"}`;
    sendLog("STEP", `Flashing ${targetPart}...`);
    sendProgress(`Flashing ${targetPart}...`, 92);
    const fl = await execAsync("fastboot", ["-s", fbSerial, "flash", targetPart, localPatched], 60000);
    if (fl.code !== 0) throw new Error(`Flash failed: ${fl.out}`);

    await execAsync("fastboot", ["-s", fbSerial, "reboot"], 10000);
    sendProgress("Done", 100);
    sendLog("OK", `Magisk ${rel.tag_name} installed and flashed to ${targetPart}!`);
    return { ok: true, mode: "flashed", tag: rel.tag_name };
  } catch (err) {
    sendLog("ERR", err.message);
    sendProgress(`Error: ${err.message}`, 0);
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("uninstall-magisk", async (_e, { serial, mode, bootImgPath, slot, partition }) => {
  try {
    if (mode !== "fastboot") {
      sendLog("STEP", "Rebooting to bootloader...");
      sendProgress("Rebooting to bootloader...", 25);
      await execAsync("adb", serial ? ["-s", serial, "reboot", "bootloader"] : ["reboot", "bootloader"], 10000);
    }
    let fbSerial = null;
    for (let i = 0; i < 45; i++) {
      const fb = await execAsync("fastboot", ["devices"], 5000);
      for (const line of fb.out.split(/\r?\n/)) {
        const p = line.trim().split(/\s+/);
        if (p.length >= 2 && p[1] === "fastboot") { fbSerial = p[0]; break; }
      }
      if (fbSerial) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (!fbSerial) throw new Error("Bootloader fastboot device not found.");

    const targetPart = `${partition || "boot"}_${slot || "a"}`;
    sendLog("STEP", `Flashing stock image to ${targetPart}...`);
    sendProgress(`Restoring ${targetPart}...`, 70);
    const fl = await execAsync("fastboot", ["-s", fbSerial, "flash", targetPart, bootImgPath], 60000);
    if (fl.code !== 0) throw new Error(`Flash failed: ${fl.out}`);

    await execAsync("fastboot", ["-s", fbSerial, "reboot"], 10000);
    sendProgress("Done", 100);
    sendLog("OK", `Stock ${targetPart} restored (Magisk uninstalled).`);
    return { ok: true };
  } catch (err) {
    sendLog("ERR", err.message);
    sendProgress(`Error: ${err.message}`, 0);
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("start-update", async (_e, { asset, flash, codename, serial, mode }) => {
  try {
    fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
    const xzPath = path.join(DOWNLOADS_DIR, asset.name);
    const rawImg = xzPath.replace(/\.xz$/, "");
    let targetImg = rawImg;

    // 1. Download
    if (fs.existsSync(xzPath) && fs.statSync(xzPath).size === asset.size) {
      sendLog("STEP", `[1/4] Already downloaded: ${asset.name}`);
      sendProgress("Download ready", 25);
    } else {
      sendLog("STEP", `[1/4] Downloading ${asset.name}...`);
      sendProgress("Downloading...", 2);
      await downloadFile(asset.url, xzPath, asset.size, (cur, total) => {
        const pct = Math.min(25, Math.floor((cur * 25) / total));
        sendProgress(`Downloading: ${Math.floor(cur / 1048576)} / ${Math.floor(total / 1048576)} MB`, pct);
      });
      sendLog("OK", "[1/4] Download complete.");
    }

    // 2. Extract
    if (fs.existsSync(rawImg) && fs.statSync(rawImg).size > 2e9) {
      sendLog("STEP", "[2/4] Raw image already extracted.");
    } else {
      sendLog("STEP", "[2/4] Extracting .img.xz...");
      sendProgress("Extracting (xz)...", 35);
      const xzRes = await execAsync("xz", ["-d", "-k", "-f", xzPath], 300000);
      if (xzRes.code !== 0) throw new Error(`xz failed: ${xzRes.out}`);
    }
    sendProgress("Extracted", 45);

    // 3. Conditional device-specific patch (NX709J only, when debugfs is present)
    const dbgCheck = await execAsync("debugfs", ["-V"], 5000);
    if (codename === "NX709J" && dbgCheck.code === 0) {
      const pDir = getPatchesDir();
      const patchedImg = rawImg.replace(/\.img$/, "_nx709j_patched.img");
      sendLog("STEP", "[3/4] Applying NX709J fan & /persist SELinux patches...");
      sendProgress("Patching NX709J image...", 55);
      fs.copyFileSync(rawImg, patchedImg);
      const xaSys = path.join(pDir, "xa_system_file.bin");
      const xaPhh = path.join(pDir, "xa_phhsu_exec.bin");
      const dbgScript = path.join(DOWNLOADS_DIR, "debugfs_cmds.txt");
      const cmds = [
        "rm /system/bin/phh-on-boot.sh",
        `write ${path.join(pDir, "phh-on-boot.sh")} /system/bin/phh-on-boot.sh`,
        "sif /system/bin/phh-on-boot.sh mode 0100755",
        "sif /system/bin/phh-on-boot.sh uid 0",
        "sif /system/bin/phh-on-boot.sh gid 2000",
        `ea_set -f ${xaPhh} /system/bin/phh-on-boot.sh security.selinux`,
        "rm /system/bin/nubia-fan-sync.sh",
        `write ${path.join(pDir, "nubia-fan-sync.sh")} /system/bin/nubia-fan-sync.sh`,
        "sif /system/bin/nubia-fan-sync.sh mode 0100755",
        "sif /system/bin/nubia-fan-sync.sh uid 0",
        "sif /system/bin/nubia-fan-sync.sh gid 2000",
        `ea_set -f ${xaSys} /system/bin/nubia-fan-sync.sh security.selinux`,
        "rm /system/etc/init/vndk.rc",
        `write ${path.join(pDir, "vndk.rc")} /system/etc/init/vndk.rc`,
        "sif /system/etc/init/vndk.rc mode 0100644",
        "sif /system/etc/init/vndk.rc uid 0",
        "sif /system/etc/init/vndk.rc gid 0",
        `ea_set -f ${xaSys} /system/etc/init/vndk.rc security.selinux`,
        "rm /system/product/overlay/nubia-nx709j-framework-res.apk",
        `write ${path.join(pDir, "nubia-nx709j-framework-res.apk")} /system/product/overlay/nubia-nx709j-framework-res.apk`,
        "sif /system/product/overlay/nubia-nx709j-framework-res.apk mode 0100644",
        "sif /system/product/overlay/nubia-nx709j-framework-res.apk uid 0",
        "sif /system/product/overlay/nubia-nx709j-framework-res.apk gid 0",
        `ea_set -f ${xaSys} /system/product/overlay/nubia-nx709j-framework-res.apk security.selinux`,
        "rm /system/product/overlay/nubia-nx709j-systemui.apk",
        `write ${path.join(pDir, "nubia-nx709j-systemui.apk")} /system/product/overlay/nubia-nx709j-systemui.apk`,
        "sif /system/product/overlay/nubia-nx709j-systemui.apk mode 0100644",
        "sif /system/product/overlay/nubia-nx709j-systemui.apk uid 0",
        "sif /system/product/overlay/nubia-nx709j-systemui.apk gid 0",
        `ea_set -f ${xaSys} /system/product/overlay/nubia-nx709j-systemui.apk security.selinux`,
      ].join("\n") + "\n";
      fs.writeFileSync(dbgScript, cmds, "utf8");
      const dbgRes = await execAsync("debugfs", ["-w", "-f", dbgScript, patchedImg], 120000);
      if (dbgRes.code !== 0) throw new Error(`debugfs error: ${dbgRes.out}`);
      sendProgress("Verifying image (e2fsck)...", 65);
      const fsck = await execAsync("e2fsck", ["-fy", patchedImg], 120000);
      if (fsck.code !== 0 && fsck.code !== 1) throw new Error(`e2fsck failed: ${fsck.out}`);
      targetImg = patchedImg;
      sendLog("OK", `[3/4] Patched NX709J image ready.`);
    } else {
      sendLog("INFO", `[3/4] Standard GSI image ready (no device patch needed for ${codename || "generic"}).`);
    }

    if (!flash) {
      sendProgress("Done", 100);
      return { ok: true, imagePath: targetImg };
    }

    // 4. Flash via fastbootd
    if (mode !== "fastboot") {
      sendLog("STEP", "[4/4] Rebooting to fastbootd...");
      sendProgress("Rebooting to fastbootd...", 72);
      await execAsync("adb", serial ? ["-s", serial, "reboot", "fastboot"] : ["reboot", "fastboot"], 10000);
    }

    let fbSerial = null;
    for (let i = 0; i < 45; i++) {
      const fb = await execAsync("fastboot", ["devices"], 5000);
      for (const line of fb.out.split(/\r?\n/)) {
        const p = line.trim().split(/\s+/);
        if (p.length >= 2 && p[1] === "fastboot") {
          fbSerial = p[0];
          break;
        }
      }
      if (fbSerial) break;
      if (i === 10) sendLog("WARN", "Waiting for fastbootd — replug USB if needed.");
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (!fbSerial) throw new Error("fastbootd device not found. Check USB connection.");

    const sl = await execAsync("fastboot", ["-s", fbSerial, "getvar", "current-slot"], 5000);
    const slot = sl.out.includes("current-slot: b") ? "b" : "a";
    const part = `system_${slot}`;
    sendLog("STEP", `[4/4] Flashing ${part} (no wipe)...`);
    sendProgress(`Flashing ${part}...`, 80);

    await new Promise((resolve, reject) => {
      const proc = spawn("fastboot", ["-s", fbSerial, "flash", part, targetImg], { env: ENV, shell: process.platform === "win32" });
      proc.stdout.on("data", (d) => sendLog("INFO", d.toString().trim()));
      proc.stderr.on("data", (d) => sendLog("INFO", d.toString().trim()));
      proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`fastboot flash failed (code ${code})`))));
    });

    sendProgress("Rebooting...", 95);
    await execAsync("fastboot", ["-s", fbSerial, "reboot"], 10000);
    sendProgress("Done", 100);
    sendLog("OK", "Dirty flash completed and device rebooting!");
    return { ok: true, imagePath: targetImg };
  } catch (err) {
    sendLog("ERR", err.message);
    sendProgress(`Error: ${err.message}`, 0);
    return { ok: false, error: err.message };
  }
});
