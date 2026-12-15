#!/usr/bin/env bash
## Assemble the three DMK Mart staff WebView apps from the generated RN 0.88.1
## templates: /tmp/gen-admin, /tmp/gen-salesteam, /tmp/gen-warehouse
## → /home/z/my-project/staff/{admin,salesteam,warehouse}
set -euo pipefail

declare -A APP_NAME=( [admin]="DMKAdminApp" [salesteam]="DMKSalesteamApp" [warehouse]="DMKWarehouseApp" )
declare -A DISPLAY=( [admin]="DMK Mart Admin" [salesteam]="DMK Mart Salesteam" [warehouse]="DMK Mart Warehouse" )
declare -A PKG=( [admin]="com.dmkmart.admin" [salesteam]="com.dmkmart.salesteam" [warehouse]="com.dmkmart.warehouse" )
declare -A ROUTE=( [admin]="/admin" [salesteam]="/salesteam" [warehouse]="/warehouse" )

STAFF=/home/z/my-project/staff
rm -rf "$STAFF"

for key in admin salesteam warehouse; do
  name=${APP_NAME[$key]}
  dest="$STAFF/$key"
  src="/tmp/gen-${key}"
  echo "== $key → $dest"

  mkdir -p "$dest"
  # template scaffolding minus the JS we replace
  for f in .bundle .eslintrc.js .gitignore .prettierrc.js .watchmanconfig Gemfile babel.config.js index.js jest.config.js metro.config.js package.json tsconfig.json android ios; do
    cp -r "$src/$f" "$dest/$f"
  done

  # android display name
  cat > "$dest/android/app/src/main/res/values/strings.xml" <<EOF
<resources>
    <string name="app_name">${DISPLAY[$key]}</string>
</resources>
EOF

  # iOS display name (GNU sed)
  sed -i "s|<string>${name}</string>|<string>${DISPLAY[$key]}</string>|" "$dest/ios/$name/Info.plist"

  # app.json — name MUST match the registered component + native moduleName
  cat > "$dest/app.json" <<EOF
{
  "name": "${name}",
  "displayName": "${DISPLAY[$key]}"
}
EOF

  # package.json — same RN 0.88.1 as the customer app + the WebView dep
  PKGFILE="$dest/package.json" PKGNAME="${PKG[$key]}" node <<'NODE'
const fs = require("fs");
const p = JSON.parse(fs.readFileSync(process.env.PKGFILE, "utf8"));
p.name = process.env.PKGNAME;
p.dependencies["react-native-webview"] = "^14.4.0";
delete p.dependencies["@react-native/new-app-screen"];
p.scripts.start = "react-native start";
fs.writeFileSync(process.env.PKGFILE, JSON.stringify(p, null, 2) + "\n");
NODE
done
echo "== assembled"
