"""Extract package / versionCode / versionName / signing cert from APK & AAB.
Usage: python3 parse_app_meta.py <file.apk|file.aab> ...
- APK: pyaxmlparser for manifest + manual APK Signature Scheme v2 cert extraction.
- AAB: base/manifest/AndroidManifest.xml is protobuf — fields:
  1=version_code(varint) 3=package(str) 4=version_name(str) 10/11/12=sdk wrappers.
"""
import sys, zipfile, struct, hashlib, re


def uvarint(buf, i):
    r = 0
    s = 0
    while True:
        b = buf[i]
        i += 1
        r |= (b & 0x7F) << s
        if not (b & 0x80):
            return r, i
        s += 7


def proto_fields(buf):
    i = 0
    out = []
    while i < len(buf):
        try:
            key, i = uvarint(buf, i)
            fno, wt = key >> 3, key & 7
            if wt == 0:
                v, i = uvarint(buf, i)
                out.append((fno, "varint", v))
            elif wt == 2:
                ln, i = uvarint(buf, i)
                out.append((fno, "bytes", buf[i : i + ln]))
                i += ln
            elif wt == 5:
                out.append((fno, "f32", buf[i : i + 4]))
                i += 4
            elif wt == 1:
                out.append((fno, "f64", buf[i : i + 8]))
                i += 8
            else:
                break
        except IndexError:
            break
    return out


def aab_meta(path):
    z = zipfile.ZipFile(path)
    raw = z.read("base/manifest/AndroidManifest.xml")
    info = {}
    for fno, t, v in proto_fields(raw):
        if fno == 1 and t == "varint":
            info["versionCode"] = v
        elif fno == 3 and t == "bytes":
            info["package"] = v.decode("utf-8", "replace")
        elif fno == 4 and t == "bytes":
            info["versionName"] = v.decode("utf-8", "replace")
        elif fno in (10, 11, 12) and t == "bytes":
            name = {10: "minSdk", 11: "maxSdk", 12: "targetSdk"}[fno]
            for f2, t2, v2 in proto_fields(v):
                if f2 == 1 and t2 == "varint":
                    info[name] = v2
    return info


def apk_v2_cert_sha256(path):
    """Find the APK Signing Block (v2) and hash the first X.509 cert (DER)."""
    data = open(path, "rb").read()
    magic = b"APK Sig Block 42"
    pos = data.find(magic)
    if pos < 0:
        return None
    # layout: [size8][pairs...][size8][magic16] — second size field is right before magic
    footer_size = struct.unpack("<Q", data[pos - 8 : pos])[0]
    pairs_start = pos - 8 - footer_size
    pairs_end = pos - 8
    i = pairs_start
    while i < pairs_end - 8:
        plen = struct.unpack("<Q", data[i : i + 8])[0]
        pid = struct.unpack("<I", data[i + 8 : i + 12])[0]
        val = data[i + 12 : i + 8 + plen]
        if pid == 0x7109871A:  # v2 signature block
            # signers sequence -> each signer: [len4][signed data len4][...] nested len-prefixed
            j = 0
            signers_len = struct.unpack("<I", val[0:4])[0]
            j = 4
            signer = val[j : j + signers_len]
            # inside signer: signed_data (len4), signatures (len4), public_key (len4)
            sd_len = struct.unpack("<I", signer[0:4])[0]
            sd = signer[4 : 4 + sd_len]
            off = 4 + sd_len
            sig_len = struct.unpack("<I", signer[off : off + 4])[0]
            off += 4 + sig_len
            pk_len = struct.unpack("<I", signer[off : off + 4])[0]
            # signed_data: digests, certificates (len4 -> certs each len4), attributes
            k = 0
            dig_len = struct.unpack("<I", sd[0:4])[0]
            k = 4 + dig_len
            certs_seq_len = struct.unpack("<I", sd[k : k + 4])[0]
            k += 4
            end = k + certs_seq_len
            cert_len = struct.unpack("<I", sd[k : k + 4])[0]
            der = sd[k + 4 : k + 4 + cert_len]
            return hashlib.sha256(der).hexdigest().upper()
        i += 8 + plen
    return None


def apk_meta(path):
    from pyaxmlparser import APK

    a = APK(path)
    return {
        "package": a.package,
        "versionCode": a.version_code,
        "versionName": a.version_name,
    }


for path in sys.argv[1:]:
    print("==", path.split("/")[-1])
    try:
        if path.endswith(".aab"):
            print("   ", aab_meta(path))
        else:
            print("   ", apk_meta(path))
    except Exception as e:
        print("    manifest parse failed:", e)
    try:
        c = apk_v2_cert_sha256(path)
        print("    v2 cert sha256:", c or "(no v2 block)")
    except Exception as e:
        print("    v2 cert parse failed:", e)
