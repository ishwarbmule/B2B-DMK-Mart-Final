#!/usr/bin/env node
/**
 * Brand the app icons with the DMK Mart logo (mobile/assets/icon.png):
 *  • iOS AppIcon.appiconset — generate every slot the template Contents.json
 *    lists (iphone 20/29/40/60 @2x-3x + 1024 marketing) for all 4 apps
 *  • Android staff apps — replace ic_launcher + ic_launcher_round mipmaps
 *    (48→192 px); round variant gets circular masking like launchers expect
 *  The customer app's Android launcher icons are already branded — untouched.
 */
const fs = require("fs");
const path = require("path");
const sharp = require("/home/z/my-project/node_modules/sharp");

const ROOT = "/home/z/my-project";
const LOGO = path.join(ROOT, "mobile/assets/icon.png");
const APPS = [
  { ios: path.join(ROOT, "mobile/ios/DMKCustomerApp"), android: null },
  { ios: path.join(ROOT, "staff/admin/ios/DMKAdminApp"), android: path.join(ROOT, "staff/admin/android/app/src/main/res") },
  { ios: path.join(ROOT, "staff/salesteam/ios/DMKSalesteamApp"), android: path.join(ROOT, "staff/salesteam/android/app/src/main/res") },
  { ios: path.join(ROOT, "staff/warehouse/ios/DMKWarehouseApp"), android: path.join(ROOT, "staff/warehouse/android/app/src/main/res") },
];

async function png(size, { circle = false } = {}) {
  const img = sharp(LOGO).resize(size, size, { fit: "cover" });
  if (circle) {
    const mask = Buffer.from(
      `<svg width="${size}" height="${size}"><rect x="0" y="0" width="${size}" height="${size}" rx="${size / 2}" ry="${size / 2}"/></svg>`,
    );
    return img.composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
  }
  return img.png().toBuffer();
}

async function main() {
  for (const app of APPS) {
    // ── iOS ──
    const iconset = path.join(app.ios, "Images.xcassets/AppIcon.appiconset");
    const contents = JSON.parse(fs.readFileSync(path.join(iconset, "Contents.json"), "utf8"));
    const used = new Set();
    for (const slot of contents.images) {
      const size = parseInt(slot.size, 10);
      const px = size * parseInt(slot.scale, 10);
      const name = `icon-${px}.png`;
      fs.writeFileSync(path.join(iconset, name), await png(px));
      slot.filename = name;
      used.add(name);
    }
    fs.writeFileSync(path.join(iconset, "Contents.json"), JSON.stringify(contents, null, 2) + "\n");
    // remove template leftovers not referenced anymore
    for (const f of fs.readdirSync(iconset)) if (f.endsWith(".png") && !used.has(f)) fs.unlinkSync(path.join(iconset, f));
    console.log("ios icons:", path.basename(app.ios));

    // ── Android (staff apps) ──
    if (app.android) {
      const dpi = { "mipmap-mdpi": 48, "mipmap-hdpi": 72, "mipmap-xhdpi": 96, "mipmap-xxhdpi": 144, "mipmap-xxxhdpi": 192 };
      for (const [dir, px] of Object.entries(dpi)) {
        const d = path.join(app.android, dir);
        if (!fs.existsSync(d)) continue;
        fs.writeFileSync(path.join(d, "ic_launcher.png"), await png(px));
        fs.writeFileSync(path.join(d, "ic_launcher_round.png"), await png(px, { circle: true }));
      }
      console.log("android icons:", app.android.split("/").slice(-3).join("/"));
    }
  }
  console.log("done");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
