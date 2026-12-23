// Builds the Android app without Gradle: node android/build.mjs [--release]
// Needs JAVA_HOME (Java 17 or newer) and ANDROID_HOME with build-tools;35.0.0 and platforms;android-35.
import { execFileSync } from 'node:child_process';
import { rmSync, mkdirSync, cpSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url)), out = join(here, 'build'), { JAVA_HOME, ANDROID_HOME } = process.env, release = process.argv.includes('--release');
if (!JAVA_HOME || !ANDROID_HOME) throw new Error('Set JAVA_HOME and ANDROID_HOME first.');
const tools = join(ANDROID_HOME, 'build-tools', '35.0.0'), platform = join(ANDROID_HOME, 'platforms', 'android-35', 'android.jar'), exe = process.platform === 'win32' ? '.exe' : '';
const run = (program, ...args) => execFileSync(program, args, { stdio: 'inherit' }), java = (name) => join(JAVA_HOME, 'bin', name + exe), tool = (name) => join(tools, name + exe);
const all = (folder, end) => readdirSync(folder, { recursive: true }).filter((f) => f.endsWith(end)).map((f) => join(folder, f));

rmSync(out, { recursive: true, force: true });
for (const d of ['classes', 'dex', 'gen', 'assets']) mkdirSync(join(out, d), { recursive: true });
cpSync(join(here, '..', 'docs'), join(out, 'assets', 'www'), { recursive: true, filter: (f) => !/preview\.png$|sw\.js$/.test(f) });
run(tool('aapt2'), 'compile', '--dir', join(here, 'res'), '-o', join(out, 'res.zip'));
run(tool('aapt2'), 'link', '-I', platform, '--manifest', join(here, 'AndroidManifest.xml'), '--java', join(out, 'gen'), ...(release ? [] : ['--debug-mode']), '-o', join(out, 'raw.apk'), join(out, 'res.zip'));
run(java('javac'), '--release', '17', '-Xlint:-options', '-XDstringConcat=inline', '-encoding', 'utf8', '-cp', platform, '-d', join(out, 'classes'), ...all(join(here, 'src'), '.java'), ...all(join(out, 'gen'), '.java'));
run(java('java'), '-cp', join(tools, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--min-api', '26', release ? '--release' : '--debug', '--lib', platform, '--output', join(out, 'dex'), ...all(join(out, 'classes'), '.class'));
run(java('jar'), 'ufM', join(out, 'raw.apk'), '-C', join(out, 'dex'), 'classes.dex', '-C', out, 'assets'); // aapt2 would write the page's paths with backslashes on Windows
const apk = join(out, 'packmap.apk');
run(tool('zipalign'), '-f', '-p', '4', join(out, 'raw.apk'), apk);

// The release key stays out of this folder. Android only accepts an update signed with the same key.
let key = process.env.PACKMAP_KEY, secret = process.env.PACKMAP_KEY_PASSWORD;
if (!release) {
  key = join(here, 'debug.keystore');
  secret = 'android';
  if (!existsSync(key)) run(java('keytool'), '-genkeypair', '-keystore', key, '-storepass', secret, '-alias', 'packmap', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=packmap test');
}
if (!key || !secret) throw new Error('Set PACKMAP_KEY and PACKMAP_KEY_PASSWORD to sign a release.');
execFileSync(java('java'), ['-jar', join(tools, 'lib', 'apksigner.jar'), 'sign', '--ks', key, '--ks-pass', 'env:PACKMAP_SIGN', apk], { stdio: 'inherit', env: { ...process.env, PACKMAP_SIGN: secret } });
run(tool('zipalign'), '-c', '-p', '4', apk);
console.log(`${apk} (${Math.round(statSync(apk).size / 1024)} KB)`);
