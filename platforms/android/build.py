"""Build the internal Android host using local SDK tools. Never install or publish."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import runpy
import secrets
import shutil
import subprocess
import tempfile
from xml.etree import ElementTree
from zipfile import ZipFile, ZipInfo


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SDK = Path(os.environ.get("ANDROID_HOME", os.environ.get("ANDROID_SDK_ROOT", "")))
TOOLS = SDK / "build-tools/36.0.0"
ANDROID = SDK / "platforms/android-35/android.jar"
JDK = Path(os.environ.get("JAVA_HOME", ""))
JVM = ("-Xmx256m", "-XX:TieredStopAtLevel=1", "-XX:ActiveProcessorCount=2", "-Dfile.encoding=UTF-8")
PACKAGE = "app.beatroom.practice.internal"
CORE = ("Brp", "Documents", "Score", "WaveRange")
APK = "Beatroom-internal.apk"


def exe(folder, name):
    return folder / (name + (".exe" if os.name == "nt" else ""))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(out, check, gson):
    if not ANDROID.is_file() or not exe(JDK / "bin", "java").is_file():
        raise SystemExit("Set ANDROID_HOME (platform 35 and Build Tools 36.0.0) and JAVA_HOME (JDK 17+).")
    if out == ROOT or out.is_relative_to(ROOT) and not out.is_relative_to(ROOT / ".local"):
        raise SystemExit("Use a private build folder outside the source tree or inside .local.")
    if check and not gson.is_file():
        raise SystemExit("Host checks need Android Studio's existing Gson JAR. Set --gson to its path.")
    out.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(prefix="build-", dir=out) as folder:
        work = Path(folder)
        env = dict(os.environ, TMP=folder, TEMP=folder, TMPDIR=folder)
        java = (exe(JDK / "bin", "java"), *JVM, f"-Djava.io.tmpdir={work}")
        javac = (exe(JDK / "bin", "javac"), "-J-Xmx192m", "-J-XX:TieredStopAtLevel=1",
                 "-J-XX:ActiveProcessorCount=2", "-J-Duser.language=en", "-encoding", "UTF-8")
        aapt = exe(TOOLS, "aapt2")
        align = exe(TOOLS, "zipalign")
        signer = (*java, "-jar", TOOLS / "lib/apksigner.jar")

        def run(*cmd, capture=False):
            result = subprocess.run(cmd, cwd=work, env=env, check=True, timeout=40,
                                    stdout=subprocess.PIPE if capture else None)
            return result.stdout.decode("utf-8") if capture else ""

        node = shutil.which("node")
        if not node:
            raise SystemExit("Node is required for build-time demo synthesis.")
        run(node, "--check", HERE / "mobile.js")
        run(node, HERE / "prepare.cjs", work, "check" if check else "build")
        if check:
            # Only the host tests replace android.util's streaming reader/writer with Gson.
            # The APK compiles the original sources against android.jar, never this copy.
            tests = work / "checks"
            tests.mkdir()
            adapter = tests / "Documents.java"
            adapter.write_text((HERE / "src/Documents.java").read_text("utf-8")
                               .replace("import android.util.Json", "import com.google.gson.stream.Json"), "utf-8")
            run(*javac, "-cp", gson, "-d", tests, HERE / "test/Check.java", adapter,
                *(HERE / f"src/{name}.java" for name in CORE if name != "Documents"))
            run(*java, "-ea", "-cp", os.pathsep.join([str(gson), str(tests)]), PACKAGE + ".Check", work)

        brand = runpy.run_path(str(HERE.parent / "brand/brand-icons.py"))
        brand["android_resources"](work / "res", ElementTree.parse(ROOT / "web/mark.svg").getroot(), None)
        run(aapt, "compile", "--dir", "res", "-o", "res.zip")
        run(aapt, "link", "-o", "bundle.apk", "-I", ANDROID, "--manifest", HERE / "AndroidManifest.xml",
            "-A", "assets", "res.zip")
        classes = work / "classes"
        classes.mkdir()
        run(*javac, "-source", "8", "-target", "8", "-bootclasspath",
            os.pathsep.join([str(ANDROID), str(TOOLS / "core-lambda-stubs.jar")]), "-d", classes,
            *(HERE / f"src/{name}.java" for name in (*CORE, "MainActivity", "OfflineClient")))
        with ZipFile(work / "classes.jar", "w") as jar:
            for entry in sorted(classes.rglob("*.class")):
                jar.write(entry, entry.relative_to(classes))
        run(*java, "-cp", TOOLS / "lib/d8.jar", "com.android.tools.r8.D8", "--lib", ANDROID,
            "--min-api", "26", "--output", work, "classes.jar")
        # Write local and central ZIP headers with the same encoder and fixed timestamps.
        with ZipFile(work / "bundle.apk") as bundle, ZipFile(work / "unsigned.apk", "w") as archive:
            for entry in bundle.infolist():
                archive.writestr(ZipInfo(entry.filename), bundle.read(entry), compress_type=entry.compress_type)
            archive.writestr(ZipInfo("classes.dex"), (work / "classes.dex").read_bytes())
        run(align, "-f", "4", "unsigned.apk", "aligned.apk")

        # This private development identity only supports reinstalling internal builds.
        key = out / "test.p12"
        password = out / "test.secret"
        if not key.exists() and not password.exists():
            env["SIGN_PASS"] = secrets.token_urlsafe(32)
            run(exe(JDK / "bin", "keytool"), "-genkeypair", "-storetype", "PKCS12",
                "-keystore", work / "test.p12", "-storepass:env", "SIGN_PASS", "-alias", "internal",
                "-keyalg", "RSA", "-keysize", "2048", "-validity", "365", "-dname", "CN=Beatroom Internal")
            password.write_text(env["SIGN_PASS"], "ascii")
            (work / "test.p12").rename(key)
        env["SIGN_PASS"] = password.read_text("ascii").strip()
        run(*signer, "sign", "--ks", key, "--ks-pass", "env:SIGN_PASS",
            "--v4-signing-enabled", "false", "--out", APK, "aligned.apk")
        env.pop("SIGN_PASS")
        signed = run(*signer, "verify", "--verbose", "--print-certs", APK, capture=True)
        run(align, "-c", "4", APK)
        metadata = run(aapt, "dump", "badging", APK, capture=True)
        if "uses-permission:" in metadata or f"package: name='{PACKAGE}'" not in metadata:
            raise ValueError("Unexpected Android package or permissions")
        with ZipFile(work / APK) as archive:
            assets = {file.relative_to(work).as_posix():digest(file)
                      for file in (work / "assets").rglob("*") if file.is_file()}
            if {n for n in archive.namelist() if n.startswith("assets/")} != set(assets):
                raise ValueError("Unexpected packaged asset")
            for name, sha in assets.items():
                if hashlib.sha256(archive.read(name)).hexdigest() != sha:
                    raise ValueError(name)
        summary = {"file":APK, "sha256":digest(work / APK), "bytes":(work / APK).stat().st_size,
                   "signature":signed.splitlines(), "badging":metadata.splitlines(),
                   "assets":assets, "hostChecks":check}
        if check:
            for name in ("NightRide.beatroom", "NightRide-damaged.beatroom", "NightRide-light.beatroom"):
                (work / name).replace(out / name)
        (work / APK).replace(out / APK)
        (out / "build-receipt.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", "utf-8")
        print(signed)
        print(APK, summary["bytes"], summary["sha256"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--check", action="store_true", help="Also run JVM checks on synthetic exports.")
    parser.add_argument("--gson", type=Path, default=JDK.parent / "lib/intellij.libraries.gson.jar")
    args = parser.parse_args()
    build(args.output.resolve(), args.check, args.gson.resolve())
