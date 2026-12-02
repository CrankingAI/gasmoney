import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { readFileSync } from "node:fs";
import { c, emitJson, isJson, note, say } from "../core/output.ts";
import { GmError, Exit, usageError } from "../core/errors.ts";
import { cdpCredentials, keyFrom, parseCdpKeyJson, readCdpKeyFile, removeCdpCredentials, saveCdpCredentials } from "../faucets/cdp.ts";

/** Show a key id without making it copy-pasteable in full. */
const shortId = (id: string) => (id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id);

function status() {
  const cdp = cdpCredentials();
  return { cdp: cdp ? { configured: true, source: cdp.source, keyId: shortId(cdp.id), alg: keyFrom(cdp.secret).alg } : { configured: false } };
}

async function ask(question: string, hidden: boolean): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stderr.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve, reject) => {
    let answered = false;
    rl.on("SIGINT", () => rl.close());
    rl.on("close", () => {
      if (answered) return;
      process.stderr.write("\n");
      reject(new GmError(Exit.usage, "cancelled; nothing saved"));
    });
    rl.question(question, (answer) => {
      answered = true;
      rl.close();
      if (hidden) process.stderr.write("\n");
      resolve(answer.trim());
    });
    muted = hidden; // the prompt itself is printed; what's typed after it isn't
  });
}

export async function cmdApiKey(provider: string | undefined, o: { file?: string; remove?: boolean }) {
  if (!provider) {
    const s = status();
    if (isJson()) return emitJson(s);
    say(
      s.cdp.configured
        ? `${c.green("✔")} cdp  ${s.cdp.keyId} ${c.dim(`(${s.cdp.alg}, from ${s.cdp.source === "env" ? "CDP_API_KEY_ID/SECRET" : "macOS Keychain"})`)}`
        : `${c.dim("–")} cdp  not configured ${c.dim("· gm apikey cdp --file ~/Downloads/cdp_api_key.json")}`,
    );
    return;
  }
  if (provider !== "cdp") throw usageError(`unknown API provider '${provider}'`, "supported: cdp (Coinbase Developer Platform faucet)");

  if (o.remove) {
    const removed = removeCdpCredentials();
    if (isJson()) return emitJson({ provider, removed });
    say(removed ? `${c.green("✔")} removed the CDP key from the Keychain` : "no CDP key in the Keychain");
    if (process.env.CDP_API_KEY_ID) note(c.yellow("  CDP_API_KEY_ID/SECRET are still set in your environment"));
    return;
  }

  let id: string;
  let secret: string;
  if (o.file) {
    ({ id, secret } = readCdpKeyFile(o.file));
  } else if (!process.stdin.isTTY) {
    ({ id, secret } = parseCdpKeyJson(readFileSync(0, "utf8"), "stdin")); // gm apikey cdp < cdp_api_key.json
  } else {
    note(c.dim("Create a key: portal.cdp.coinbase.com → Create API key (top right). It downloads cdp_api_key.json;"));
    note(c.dim("  `gm apikey cdp --file <that file>` is easiest (and the only way for legacy multi-line PEM keys)."));
    note(c.dim("  Or paste the two values from it here.\n"));
    id = await ask("API key ID: ", false);
    secret = await ask("API key secret (hidden): ", true);
    if (!id || !secret) throw usageError("both the key ID and the secret are needed");
  }
  saveCdpCredentials(id, secret);
  const s = status();
  if (isJson()) return emitJson({ provider, saved: true, ...s });
  say(`${c.green("✔")} CDP key ${shortId(id)} saved to the macOS Keychain ${c.dim(`(${keyFrom(secret).alg})`)}`);
  say(c.dim("  gm fund base-sepolia usdc now claims from Coinbase by API, no browser. --no-api to skip it."));
  if (s.cdp.configured && s.cdp.source === "env") note(c.yellow("  note: CDP_API_KEY_ID/SECRET in your environment take precedence over the Keychain"));
  if (o.file) note(c.dim(`  the key file can be deleted now: rm ${o.file}`));
}
