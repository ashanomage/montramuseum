// A stand-in phone wallet for testing WalletConnect on the live museum: it waits for a pairing URI in a file,
// pairs through Reown's relay, approves the session for Elysium with a throwaway address (no funds, no keys of
// anyone's), and answers the dapp's requests. It never signs or sends a transaction.
// node scripts/wc-wallet-test.mjs <uri-file>
import { SignClient } from "@walletconnect/sign-client";
import { readFileSync, existsSync } from "node:fs";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

const file = process.argv[2];
const acct = privateKeyToAccount(generatePrivateKey());
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const client = await SignClient.init({ projectId: process.env.WC_PROJECT_ID, metadata: { name: "Museum test wallet", description: "test", url: "https://example.invalid", icons: [] } });
client.on("session_proposal", async ({ id, params }) => {
  log("proposal from", params.proposer.metadata.name, params.proposer.metadata.url, "verify:", JSON.stringify(params.verifyContext?.verified ?? {}));
  const chains = ["eip155:99901"];
  const methods = [...new Set([...(params.optionalNamespaces?.eip155?.methods ?? []), ...(params.requiredNamespaces?.eip155?.methods ?? [])])];
  const events = ["accountsChanged", "chainChanged"];
  const { acknowledged } = await client.approve({ id, namespaces: { eip155: { chains, accounts: chains.map((c) => `${c}:${acct.address}`), methods, events } } });
  await acknowledged();
  log("APPROVED session for", acct.address);
});
client.on("session_request", async ({ topic, id, params }) => {
  const m = params.request.method;
  log("request", m);
  let result = null;
  if (m === "eth_chainId") result = "0x1863d";
  else if (m === "eth_accounts" || m === "eth_requestAccounts") result = [acct.address];
  else if (m.startsWith("wallet_")) result = null;
  else { await client.respond({ topic, response: { id, jsonrpc: "2.0", error: { code: 4200, message: "test wallet does not sign" } } }); return; }
  await client.respond({ topic, response: { id, jsonrpc: "2.0", result } });
});
log("waiting for a pairing URI in", file);
for (let i = 0; i < 240; i++) {
  if (existsSync(file)) {
    const uri = readFileSync(file, "utf8").trim();
    if (uri.startsWith("wc:")) { log("pairing"); await client.core.pairing.pair({ uri }); break; }
  }
  await new Promise((r) => setTimeout(r, 500));
}
setTimeout(() => { log("done"); process.exit(0); }, 60000);
