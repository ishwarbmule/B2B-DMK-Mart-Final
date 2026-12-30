#!/usr/bin/env python3
"""Render 10 Play Store phone screenshots (1080x1920) mirroring the real DMK Mart
B2B app screens, with the app's exact design tokens. CSS lives in PLAIN strings
(never f-strings — avoids brace escaping); f-strings build only HTML fragments."""

import os
from playwright.sync_api import sync_playwright

IMG = "/home/z/my-project/scripts/shots/img"
OUT = "/home/z/z-project-out"  # unused placeholder
OUT = "/home/z/my-project/download/play-console/screenshots"
os.makedirs(OUT, exist_ok=True)

BASE_CSS = """
* { margin:0; padding:0; box-sizing:border-box; -webkit-font-smoothing:antialiased; }
html { height:1920px; }
body { width:1080px; height:1920px; overflow:hidden; position:relative;
       font-family:'Noto Sans','DejaVu Sans',sans-serif; background:#F9FAFB; }
.statusbar { position:absolute; top:0; left:0; right:0; height:64px; background:#111111;
             display:flex; align-items:center; justify-content:space-between; padding:0 44px;
             color:#fff; font-size:26px; font-weight:600; z-index:50; }
.statusbar .right { display:flex; gap:14px; align-items:center; opacity:.95; }
.topbar { position:absolute; top:64px; left:0; right:0; height:110px; background:#111111;
          display:flex; align-items:center; gap:24px; padding:0 40px; z-index:40; }
.topbar .logo { display:flex; align-items:center; gap:16px; }
.topbar .logo img { width:64px; height:64px; border-radius:14px; }
.topbar .brand { color:#fff; font-size:34px; font-weight:800; letter-spacing:.5px; }
.topbar .brand span { color:#FACC15; }
.topbar .spacer { flex:1; }
.search { background:#1F2937; border-radius:16px; padding:16px 26px; color:#9CA3AF; font-size:28px; width:430px; }
.tabbar { position:absolute; bottom:0; left:0; right:0; height:170px; background:#fff;
          border-top:2px solid #E5E7EB; display:flex; align-items:flex-start; padding-top:22px; z-index:40; }
.tab { flex:1; display:flex; flex-direction:column; align-items:center; gap:8px; color:#6B7280; }
.tab .ic { font-size:44px; line-height:1; filter:grayscale(.4); opacity:.75; }
.tab .lb { font-size:24px; font-weight:600; }
.tab.on { color:#111111; } .tab.on .ic { filter:none; opacity:1; }
.tab.home { margin-top:-58px; }
.tab.home .disc { width:132px; height:132px; border-radius:50%; background:#FACC15; border:6px solid #111111;
                  display:flex; align-items:center; justify-content:center; font-size:58px; box-shadow:0 10px 24px rgba(0,0,0,.22); }
.tab.home .lb { color:#111111; font-weight:800; }
.content { position:absolute; top:174px; bottom:170px; left:0; right:0; overflow:hidden; padding:34px 40px; }
.content.nobar { bottom:0; }
.chiprow { display:flex; gap:16px; flex-wrap:wrap; }
.chip { background:#fff; border:2px solid #E5E7EB; color:#374151; border-radius:999px; padding:14px 28px; font-size:26px; font-weight:600; }
.chip.on { background:#111111; color:#FACC15; border-color:#111111; }
.sect { display:flex; align-items:center; justify-content:space-between; margin:36px 0 20px; }
.sect h3 { font-size:34px; color:#111111; font-weight:800; }
.sect a { color:#D97706; font-size:26px; font-weight:700; text-decoration:none; }
.card { background:#fff; border-radius:24px; border:2px solid #E5E7EB; overflow:hidden; }
.pgrid { display:grid; grid-template-columns:1fr 1fr; gap:26px; }
.pcard img { width:100%; height:300px; object-fit:cover; display:block; }
.pcard .brand { color:#F59E0B; font-size:22px; font-weight:800; text-transform:uppercase; letter-spacing:1px; }
.pcard .name { color:#111111; font-size:27px; font-weight:700; line-height:1.25; }
.pcard .price { color:#111111; font-size:30px; font-weight:800; }
.pcard .mrp { color:#6B7280; font-size:24px; text-decoration:line-through; }
.pcard .off { background:#DCFCE7; color:#16A34A; font-size:22px; font-weight:800; border-radius:8px; padding:4px 12px; }
.pcard .body { padding:20px 24px 24px; display:flex; flex-direction:column; gap:8px; }
.pcard .prow { display:flex; align-items:center; gap:14px; }
.btn { background:#FACC15; color:#111111; font-weight:800; font-size:32px; border-radius:18px;
       padding:26px; text-align:center; box-shadow:0 8px 20px rgba(250,204,21,.35); }
.btn.ghost { background:#fff; border:2px solid #111111; box-shadow:none; }
.field { background:#fff; border:2px solid #E5E7EB; border-radius:16px; padding:26px 30px; color:#9CA3AF; font-size:29px; }
.badge { display:inline-flex; align-items:center; gap:10px; border-radius:12px; padding:10px 20px; font-size:24px; font-weight:800; }
"""

P1 = IMG + "/kitchen1.png"
P2 = IMG + "/sage.png"
P3 = IMG + "/earthy.png"
P4 = IMG + "/sage2.png"
BAN = IMG + "/diwali.png"
LOGO = IMG + "/logo.png"


def statusbar():
    return '<div class="statusbar"><div>9:41</div><div class="right">▲ ▮ ▭</div></div>'


def topbar():
    return ('<div class="topbar"><div class="logo"><img src="file://' + LOGO + '"/>'
            '<div class="brand">DMK <span>Mart</span></div></div><div class="spacer"></div>'
            '<div class="search">🔍  Search 40,000+ products</div></div>')


def tabbar(active=""):
    tabs = [("Dispatch", "🚚"), ("Companies", "🏭"), ("home", "🏠"), ("Cart", "🛒"), ("My Account", "👤")]
    out = ['<div class="tabbar">']
    for name, ic in tabs:
        on = ' on' if name == (active or "home") else ''
        if name == "home":
            out.append('<div class="tab home' + on + '"><div class="disc">' + ic +
                       '</div><div class="lb">HOME</div></div>')
        else:
            out.append('<div class="tab' + on + '"><div class="ic">' + ic + '</div><div class="lb">' + name + '</div></div>')
    out.append("</div>")
    return "".join(out)


def pcard(img, brand, name, price, mrp, off):
    return ('<div class="card pcard"><img src="file://' + img + '"/><div class="body">'
            '<div class="brand">' + brand + '</div><div class="name">' + name + '</div>'
            '<div class="prow"><span class="price">₹' + price + '</span><span class="mrp">₹' + mrp +
            '</span><span class="off">' + off + ' OFF</span></div>'
            '<div style="color:#6B7280;font-size:24px;">MOQ 6 pcs · Free delivery above ₹5,000</div>'
            '</div></div>')


def wrap(css, body, nobar=False):
    return ('<!doctype html><html><head><meta charset="utf-8"><style>' + BASE_CSS + css +
            '</style></head><body>' + statusbar() + body + '</body></html>')


CSS_SPLASH = """
.sp { position:absolute; inset:0; background:#111111; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:40px; }
.sp img { width:340px; height:340px; border-radius:60px; box-shadow:0 20px 60px rgba(250,204,21,.25); }
.sp h1 { color:#fff; font-size:88px; font-weight:900; letter-spacing:2px; } .sp h1 span { color:#FACC15; }
.sp p { color:#9CA3AF; font-size:34px; letter-spacing:6px; text-transform:uppercase; }
.sp .dots { color:#FACC15; font-size:40px; letter-spacing:12px; }
"""
BODY_SPLASH = ('<div class="sp"><img src="file://' + LOGO + '"/><h1>DMK <span>MART</span></h1>'
               '<p>India\'s Trusted B2B Marketplace</p><div class="dots">• • •</div></div>')

CSS_LOGIN = """
.lg { position:absolute; inset:0; background:#fff; padding:150px 60px 0; }
.lg img { width:150px; height:150px; border-radius:30px; margin:0 auto; display:block; }
.lg h1 { text-align:center; font-size:56px; color:#111111; margin:26px 0 6px; font-weight:900; }
.lg h1 span { color:#FACC15; }
.lg .sub { text-align:center; color:#6B7280; font-size:28px; margin-bottom:44px; }
.tabs { display:flex; background:#F3F4F6; border-radius:18px; padding:10px; gap:10px; margin-bottom:36px; }
.tabs div { flex:1; text-align:center; padding:22px; border-radius:14px; font-size:29px; font-weight:700; color:#6B7280; }
.tabs div.on { background:#111111; color:#FACC15; }
.lbl { font-size:26px; color:#374151; font-weight:700; margin:26px 0 12px; }
.chips { display:flex; gap:14px; flex-wrap:wrap; }
.chip2 { border:2px solid #E5E7EB; border-radius:999px; padding:16px 26px; font-size:25px; font-weight:700; color:#374151; }
.chip2.on { background:#FEF3C7; border-color:#FACC15; color:#92400E; }
.forgot { text-align:right; color:#D97706; font-size:26px; font-weight:700; margin:18px 0 30px; }
.gps { display:flex; gap:14px; align-items:center; background:#FEF3C7; color:#92400E; border-radius:14px; padding:18px 24px; font-size:24px; font-weight:600; margin-top:34px; }
"""
BODY_LOGIN = ('<div class="lg"><img src="file://' + LOGO + '"/><h1>DMK <span>Mart</span> B2B</h1>'
              '<div class="sub">Wholesale rates for your shop — delivered</div>'
              '<div class="tabs"><div class="on">Sign in</div><div>Create account</div></div>'
              '<div class="lbl">Account type</div>'
              '<div class="chips"><div class="chip2 on">Retailer</div><div class="chip2">Semi-Wholesaler</div>'
              '<div class="chip2">Wholesaler</div><div class="chip2">Distributor</div></div>'
              '<div class="lbl">Mobile / Email</div>'
              '<div style="background:#fff;border:2px solid #D1D5DB;border-radius:16px;padding:28px 30px;color:#111111;font-size:30px;font-weight:600;">+91 98765 43210</div>'
              '<div class="lbl">Password</div>'
              '<div style="background:#fff;border:2px solid #D1D5DB;border-radius:16px;padding:28px 30px;color:#111111;font-size:30px;font-weight:600;">••••••••••</div>'
              '<div class="forgot">Forgot password?</div><div class="btn">Sign in →</div>'
              '<div class="gps">📍 Your shop location is pinned automatically at signup</div></div>')

CSS_WAREHOUSE = """
.wh { position:absolute; inset:0; background:#F9FAFB; padding:170px 60px 0; }
.wh h1 { font-size:54px; color:#111111; font-weight:900; margin-bottom:10px; }
.wh p { color:#6B7280; font-size:28px; margin-bottom:44px; }
.wh .card { padding:34px; margin-bottom:26px; display:flex; gap:24px; align-items:center; }
.wh .card.sel { border-color:#FACC15; background:#FFFBEB; box-shadow:0 8px 24px rgba(250,204,21,.25); }
.wh .radio { width:44px; height:44px; border-radius:50%; border:4px solid #D1D5DB; }
.wh .card.sel .radio { border-color:#FACC15; background:radial-gradient(circle, #FACC15 40%, transparent 45%); }
.wh h3 { font-size:32px; color:#111111; } .wh .d { color:#6B7280; font-size:26px; margin-top:6px; }
.wh .km { margin-left:auto; color:#16A34A; font-size:26px; font-weight:800; background:#DCFCE7; border-radius:10px; padding:8px 16px; }
"""
BODY_WAREHOUSE = ('<div class="wh"><h1>Choose your pickup point</h1>'
                  '<p>Pickup & delivery rates depend on the warehouse you pick.</p>'
                  '<div class="card sel"><div class="radio"></div><div><h3>Katraj Main Warehouse</h3>'
                  '<div class="d">Pune · pickup + delivery</div></div><div class="km">2.4 km</div></div>'
                  '<div class="card"><div class="radio"></div><div><h3>Hadapsar Godown</h3>'
                  '<div class="d">Pune · pickup + delivery</div></div><div class="km">6.1 km</div></div>'
                  '<div class="card"><div class="radio"></div><div><h3>Bhosari Dispatch Point</h3>'
                  '<div class="d">Pune · delivery only</div></div><div class="km">11.8 km</div></div>'
                  '<div style="height:40px"></div><div class="btn">Continue with Katraj →</div>'
                  '<div style="text-align:center;color:#6B7280;font-size:25px;margin-top:26px;">'
                  'You can switch the warehouse anytime from My Account.</div></div>')

CSS_HOME = """
.offer { position:relative; border-radius:26px; overflow:hidden; height:360px; }
.offer img { width:100%; height:100%; object-fit:cover; }
.offer .txt { position:absolute; left:44px; top:60px; }
.offer .t1 { background:#FACC15; color:#111111; font-weight:900; font-size:40px; display:inline-block; padding:12px 26px; border-radius:14px; }
.offer .t2 { color:#fff; font-size:30px; font-weight:700; text-shadow:0 2px 12px rgba(0,0,0,.6); margin-top:18px; }
.cats { display:flex; gap:16px; margin-top:30px; }
.cat { background:#111111; color:#fff; border-radius:16px; padding:20px 26px; font-size:26px; font-weight:700; }
.cat.y { background:#FACC15; color:#111111; }
"""
BODY_HOME = (topbar() + '<div class="content">' + tabbar("") +
             '<div class="offer"><img src="file://' + BAN + '"/><div class="txt">'
             '<div class="t1">DIWALI OFFER — extra 5% OFF</div>'
             '<div class="t2">On all kitchenware & appliances · this week only</div></div></div>'
             '<div class="cats"><div class="cat y">All</div><div class="cat">Kitchenware</div>'
             '<div class="cat">Steel & Plastic</div><div class="cat">Appliances</div><div class="cat">Garden</div></div>'
             '<div class="sect"><h3>Featured for your shop</h3><a href="#">View all →</a></div>'
             '<div class="pgrid">' + pcard(P1, "MILTON", "Thermosteel Flip Lid Flask 1000ml", "1,049", "1,299", "19%")
             + pcard(P2, "PRESTIGE", "Omni Plus Non-Stick Cookware Set", "2,149", "2,799", "23%") + '</div>'
             '<div class="sect"><h3>Ready to dispatch today</h3><a href="#">See all →</a></div>'
             '<div class="pgrid">' + pcard(P3, "BOROSIL", "Endeavour Glass Storage Set — 6 pcs", "899", "1,099", "18%")
             + pcard(P4, "CELLO", "Sage Fresh Kitchen Canister Trio", "649", "799", "19%") + '</div></div>')

CSS_COMPANIES = """
.br { display:flex; align-items:center; gap:28px; padding:30px; margin-bottom:24px; }
.br img { width:120px; height:120px; object-fit:contain; background:#fff; }
.br h3 { font-size:32px; color:#111111; } .br .d { color:#6B7280; font-size:25px; margin-top:6px; }
.br .n { margin-left:auto; background:#FEF3C7; color:#92400E; font-weight:800; font-size:26px; border-radius:12px; padding:12px 20px; }
"""
BODY_COMPANIES = (topbar() + '<div class="content">' + tabbar("companies") +
                  '<h2 style="font-size:44px;color:#111111;font-weight:900;">Browse Companies</h2>'
                  '<div style="color:#6B7280;font-size:27px;margin:8px 0 30px;">39 brands · direct factory rates</div>'
                  '<div class="field" style="margin-bottom:30px;">🔍  Search a company…</div>'
                  '<div class="card br"><img src="file://' + IMG + '/br_prestige.png"/><div><h3>Prestige Ltd</h3>'
                  '<div class="d">Cookware · Appliances · Bottles</div></div><div class="n">212 SKUs</div></div>'
                  '<div class="card br"><img src="file://' + IMG + '/br_milton.png"/><div><h3>Milton Kitchenware</h3>'
                  '<div class="d">Flasks · Casseroles · Storage</div></div><div class="n">186 SKUs</div></div>'
                  '<div class="card br"><img src="file://' + IMG + '/br_borosil.png"/><div><h3>Borosil Kitchenware</h3>'
                  '<div class="d">Glass · Storage · Dining</div></div><div class="n">142 SKUs</div></div>'
                  '<div class="card br"><img src="file://' + IMG + '/br_hawkins.png"/><div><h3>Hawkins Pvt</h3>'
                  '<div class="d">Pressure Cookers · Cookware</div></div><div class="n">64 SKUs</div></div>'
                  '<div class="card br"><img src="file://' + IMG + '/br_anjali.png"/><div><h3>Anjali Kitchenware</h3>'
                  '<div class="d">Tawas · Kadais · Non-stick</div></div><div class="n">98 SKUs</div></div></div>')

CSS_PRODUCTS = ""
BODY_PRODUCTS = (topbar() + '<div class="content">' + tabbar("") +
                 '<h2 style="font-size:44px;color:#111111;font-weight:900;">Milton Kitchenware</h2>'
                 '<div style="color:#6B7280;font-size:27px;margin:8px 0 26px;">186 products · sorted by popularity</div>'
                 '<div class="chiprow" style="margin-bottom:30px;"><div class="chip on">All</div>'
                 '<div class="chip">Flasks & Jars</div><div class="chip">Casseroles</div><div class="chip">Storage</div>'
                 '<div class="chip">Under ₹500</div></div>'
                 '<div class="pgrid">' + pcard(P1, "MILTON", "Thermosteel Flip Lid Flask 1000ml", "1,049", "1,299", "19%")
                 + pcard(P4, "MILTON", "Sage Fresh Canister Set — 3 pcs", "649", "799", "19%") + '</div>'
                 '<div style="height:26px"></div>'
                 '<div class="pgrid">' + pcard(P2, "MILTON", "Orbit Coffee Mug Set of 6", "549", "699", "21%")
                 + pcard(P3, "MILTON", "Endeavour Airtight Storage 900ml", "399", "499", "20%") + '</div></div>')

CSS_PRODUCT = """
.pd img.hero { width:100%; height:560px; object-fit:cover; border-radius:24px; }
.pd .badges { display:flex; gap:14px; margin:22px 0; }
.pd .stock { background:#DCFCE7; color:#16A34A; } .pd .moq { background:#F3F4F6; color:#374151; }
.pd h2 { font-size:40px; color:#111111; font-weight:900; line-height:1.2; }
.pd .brand { color:#F59E0B; font-size:26px; font-weight:800; text-transform:uppercase; margin:8px 0 22px; }
.pd .seg { display:flex; background:#F3F4F6; border-radius:16px; padding:8px; gap:8px; margin-bottom:24px; }
.pd .seg div { flex:1; text-align:center; padding:20px; font-size:27px; font-weight:800; color:#6B7280; border-radius:12px; }
.pd .seg div.on { background:#111111; color:#FACC15; }
.pcard2 { background:#fff; border:2px solid #E5E7EB; border-radius:24px; padding:34px; }
.pcard2 .r1 { display:flex; align-items:baseline; gap:20px; }
.pcard2 .price { font-size:56px; font-weight:900; color:#111111; } .pcard2 .per { color:#6B7280; font-size:27px; }
.pcard2 .row { display:flex; justify-content:space-between; font-size:27px; color:#374151; padding:16px 0; border-bottom:2px solid #F3F4F6; }
.qty { display:flex; align-items:center; gap:26px; margin:30px 0; }
.qty .box { flex:1; display:flex; align-items:center; justify-content:space-between; background:#fff; border:2px solid #E5E7EB; border-radius:16px; padding:16px 28px; font-size:36px; font-weight:800; color:#111111; }
.margin { background:#FEF3C7; color:#92400E; font-size:25px; font-weight:700; border-radius:14px; padding:16px 24px; margin-top:26px; }
"""
BODY_PRODUCT = (topbar() + '<div class="content nobar">' + tabbar("") +
                '<div class="pd"><img class="hero" src="file://' + P1 + '"/>'
                '<div class="badges"><div class="badge stock">✓ In stock — 240 pcs</div>'
                '<div class="badge moq">MOQ 6 pcs</div></div>'
                '<h2>Thermosteel Flip Lid Flask — 1000 ml</h2><div class="brand">Milton Kitchenware</div>'
                '<div class="seg"><div class="on">DELIVERY</div><div>PICKUP</div></div>'
                '<div class="pcard2"><div class="r1"><span class="price">₹1,049</span><span class="per">/ piece</span>'
                '<span style="color:#6B7280;font-size:28px;text-decoration:line-through;">₹1,299</span>'
                '<span style="background:#DCFCE7;color:#16A34A;font-size:26px;font-weight:800;border-radius:8px;padding:6px 14px;">19% OFF</span></div>'
                '<div style="height:14px"></div>'
                '<div class="row"><span>Pickup rate</span><b>₹979 / pc</b></div>'
                '<div class="row"><span>Delivery rate</span><b>₹1,049 / pc</b></div>'
                '<div class="row" style="border:0"><span>Your shop margin</span><b style="color:#16A34A">≈ ₹310 / pc</b></div></div>'
                '<div class="qty"><div class="box"><span>−</span><span>12 pcs</span><span>+</span></div></div>'
                '<div class="btn">Add to cart — ₹12,588</div>'
                '<div class="margin">💡 Shop margin is calculated on MRP at your wholesale slabs.</div></div></div>')

CSS_CART = """
.ci { display:flex; gap:24px; padding:24px; margin-bottom:24px; }
.ci img { width:170px; height:170px; object-fit:cover; border-radius:16px; }
.ci h4 { font-size:27px; color:#111111; font-weight:700; }
.ci .b { color:#F59E0B; font-size:23px; font-weight:800; text-transform:uppercase; }
.qty2 { display:flex; align-items:center; gap:18px; margin-top:12px; }
.qty2 .b2 { border:2px solid #E5E7EB; border-radius:12px; padding:8px 20px; font-size:28px; font-weight:800; color:#111111; }
.sum { background:#fff; border:2px solid #E5E7EB; border-radius:24px; padding:34px; margin-top:10px; }
.sum .row { display:flex; justify-content:space-between; font-size:29px; color:#374151; padding:16px 0; }
.sum .tot { border-top:2px solid #E5E7EB; margin-top:8px; font-size:34px; font-weight:900; color:#111111; }
.free { color:#16A34A; font-weight:800; }
"""
BODY_CART = (topbar() + '<div class="content">' + tabbar("cart") +
             '<h2 style="font-size:44px;color:#111111;font-weight:900;">My Cart</h2>'
             '<div style="color:#6B7280;font-size:27px;margin:8px 0 28px;">3 items · delivery to Katraj Warehouse</div>'
             '<div class="card ci"><img src="file://' + P1 + '"/><div style="flex:1"><div class="b">MILTON</div>'
             '<h4>Thermosteel Flip Lid Flask 1000ml</h4>'
             '<div class="qty2"><span class="b2">−</span><span class="b2" style="border-color:#FACC15;background:#FFFBEB;">6</span>'
             '<span class="b2">+</span><span style="margin-left:auto;font-size:32px;font-weight:900;color:#111111;">₹6,294</span></div></div></div>'
             '<div class="card ci"><img src="file://' + P2 + '"/><div style="flex:1"><div class="b">PRESTIGE</div>'
             '<h4>Omni Plus Non-Stick Cookware Set</h4>'
             '<div class="qty2"><span class="b2">−</span><span class="b2" style="border-color:#FACC15;background:#FFFBEB;">1</span>'
             '<span class="b2">+</span><span style="margin-left:auto;font-size:32px;font-weight:900;color:#111111;">₹2,149</span></div></div></div>'
             '<div class="card ci"><img src="file://' + P3 + '"/><div style="flex:1"><div class="b">BOROSIL</div>'
             '<h4>Endeavour Glass Storage Set — 6 pcs</h4>'
             '<div class="qty2"><span class="b2">−</span><span class="b2" style="border-color:#FACC15;background:#FFFBEB;">1</span>'
             '<span class="b2">+</span><span style="margin-left:auto;font-size:32px;font-weight:900;color:#111111;">₹899</span></div></div></div>'
             '<div class="sum"><div class="row"><span>Items (8 pcs)</span><b>₹9,342</b></div>'
             '<div class="row"><span>Delivery</span><span class="free">FREE</span></div>'
             '<div class="row"><span>Wholesale discount</span><b style="color:#16A34A">− ₹1,102</b></div>'
             '<div class="row tot"><span>Order total</span><span>₹8,240</span></div></div>'
             '<div style="height:30px"></div><div class="btn">Place order →</div></div>')

CSS_ORDERS = """
.oc { padding:32px; margin-bottom:26px; }
.oc .r1 { display:flex; justify-content:space-between; align-items:center; }
.oc h4 { font-size:30px; color:#111111; font-weight:800; }
.oc .st { font-size:24px; font-weight:800; border-radius:10px; padding:8px 18px; }
.oc .g { background:#DCFCE7; color:#16A34A; } .oc .a { background:#FEF3C7; color:#92400E; }
.oc .b2 { background:#DBEAFE; color:#1D4ED8; }
.oc .r2 { display:flex; justify-content:space-between; color:#6B7280; font-size:26px; margin-top:14px; }
.oc .items { display:flex; gap:14px; margin-top:18px; }
.oc .items img { width:110px; height:110px; border-radius:14px; object-fit:cover; }
"""
BODY_ORDERS = (topbar() + '<div class="content">' + tabbar("myaccount") +
               '<h2 style="font-size:44px;color:#111111;font-weight:900;">My Orders</h2>'
               '<div style="color:#6B7280;font-size:27px;margin:8px 0 28px;">12 orders · last 90 days</div>'
               '<div class="card oc"><div class="r1"><h4>INV-2026-0412</h4><span class="st g">DELIVERED</span></div>'
               '<div class="r2"><span>28 Dec 2026 · 8 items</span><b style="color:#111111;font-size:30px;">₹8,240</b></div>'
               '<div class="items"><img src="file://' + P1 + '"/><img src="file://' + P2 + '"/><img src="file://' + P3 + '"/></div></div>'
               '<div class="card oc"><div class="r1"><h4>INV-2026-0397</h4><span class="st a">DISPATCHED</span></div>'
               '<div class="r2"><span>22 Dec 2026 · 14 items</span><b style="color:#111111;font-size:30px;">₹16,980</b></div>'
               '<div class="items"><img src="file://' + P4 + '"/><img src="file://' + P2 + '"/></div></div>'
               '<div class="card oc"><div class="r1"><h4>INV-2026-0385</h4><span class="st b2">CONFIRMED</span></div>'
               '<div class="r2"><span>18 Dec 2026 · 5 items</span><b style="color:#111111;font-size:30px;">₹4,310</b></div>'
               '<div class="items"><img src="file://' + P1 + '"/><img src="file://' + P4 + '"/></div></div>'
               '<div style="height:24px"></div><div class="btn ghost">Load older orders</div></div>')

CSS_ACCOUNT = """
.prof { background:#111111; border-radius:28px; padding:44px; display:flex; gap:30px; align-items:center; }
.prof .av { width:130px; height:130px; border-radius:50%; background:#FACC15; display:flex; align-items:center; justify-content:center; font-size:54px; font-weight:900; color:#111111; }
.prof h3 { color:#fff; font-size:38px; }
.prof .t { background:#FACC15; color:#111111; display:inline-block; font-size:24px; font-weight:800; border-radius:10px; padding:8px 18px; margin-top:12px; }
.prof .p { color:#9CA3AF; font-size:26px; margin-top:8px; }
.mi { display:flex; align-items:center; gap:26px; background:#fff; border:2px solid #E5E7EB; border-radius:20px; padding:32px 34px; margin-bottom:22px; }
.mi .ic { font-size:40px; } .mi h4 { font-size:30px; color:#111111; }
.mi .d { color:#6B7280; font-size:25px; margin-top:4px; }
.mi .ar { margin-left:auto; color:#9CA3AF; font-size:34px; }
"""
BODY_ACCOUNT = (topbar() + '<div class="content">' + tabbar("myaccount") +
                '<div class="prof"><div class="av">ST</div><div><h3>Shree Traders</h3>'
                '<span class="t">RETAILER</span><div class="p">+91 98765 43210 · Pune</div></div></div>'
                '<div style="height:34px"></div>'
                '<div class="mi"><div class="ic">📦</div><div><h4>My Orders</h4>'
                '<div class="d">Track, reorder and download invoices</div></div><div class="ar">›</div></div>'
                '<div class="mi"><div class="ic">🏬</div><div><h4>Warehouse & rates</h4>'
                '<div class="d">Katraj Main Warehouse — 2.4 km</div></div><div class="ar">›</div></div>'
                '<div class="mi"><div class="ic">📍</div><div><h4>Shop location</h4>'
                '<div class="d">Pinned via GPS · Katraj, Pune</div></div><div class="ar">›</div></div>'
                '<div class="mi"><div class="ic">🔑</div><div><h4>Change password</h4>'
                '<div class="d">Last changed 3 months ago</div></div><div class="ar">›</div></div>'
                '<div class="mi"><div class="ic">💬</div><div><h4>Help & support</h4>'
                '<div class="d">WhatsApp us — replies within the hour</div></div><div class="ar">›</div></div>'
                '<div class="btn ghost" style="color:#DC2626;border-color:#DC2626;">Log out</div></div>')

SCREENS = [
    ("01-splash", CSS_SPLASH, BODY_SPLASH, True),
    ("02-login", CSS_LOGIN, BODY_LOGIN, True),
    ("03-warehouse", CSS_WAREHOUSE, BODY_WAREHOUSE, True),
    ("04-home", CSS_HOME, BODY_HOME, False),
    ("05-companies", CSS_COMPANIES, BODY_COMPANIES, False),
    ("06-products", CSS_PRODUCTS, BODY_PRODUCTS, False),
    ("07-product", CSS_PRODUCT, BODY_PRODUCT, False),
    ("08-cart", CSS_CART, BODY_CART, False),
    ("09-orders", CSS_ORDERS, BODY_ORDERS, False),
    ("10-account", CSS_ACCOUNT, BODY_ACCOUNT, False),
]


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
        for name, css, body, nobar in SCREENS:
            html = wrap(css, body, nobar)
            with open("/tmp/screen.html", "w") as f:
                f.write(html)
            page.goto("file:///tmp/screen.html")
            page.wait_for_timeout(450)
            page.screenshot(path=f"{OUT}/{name}.png", clip={"x": 0, "y": 0, "width": 1080, "height": 1920})
            print("rendered", name)
        browser.close()


if __name__ == "__main__":
    main()
