import { createPublicClient, http, parseAbi, toFunctionSelector, getAddress } from "viem";
const pub = createPublicClient({ transport: http("https://rpc.montramarkets.xyz") });
const abi = parseAbi(["function allowance(address,address) view returns (uint256)", "function nonces(address) view returns (uint256)", "function DOMAIN_SEPARATOR() view returns (bytes32)", "function creator() view returns (address)", "function name() view returns (string)"]);
const P2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3", UR = "0xA13f7611115752DEB2B13813BDDE16A5073e4b45", ZAP = "0x8D92c4691A737840C7555Fc00FbbB84df5190490", FAC = "0x8263E6DA770ee872c48A57E934Fc633f519205ab", R = "0x1111111111111111111111111111111111111234";
const t = (a, f, args = []) => pub.readContract({ address: a, abi, functionName: f, args }).then(String, (e) => "revert");
for (const [n, a] of [["MONTRA", "0x063f7cc5339f92a5fd7baf3d22233044fda1f327"], ["BLOB", "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac"], ["LEASH", "0x0d442948a8748f0296af853c85ec054d875c010f"], ["BEDROCK", "0x78688be7f30a2c57614ea3ac62ad48bcc8c69806"]]) {
  console.log(n, "permit2", await t(a, "allowance", [R, P2]), "ur", await t(a, "allowance", [R, UR]), "zap", await t(a, "allowance", [R, ZAP]), "nonces", await t(a, "nonces", [R]), "dom", (await t(a, "DOMAIN_SEPARATOR")).slice(0, 10), "creator", await t(a, "creator"), "code", (await pub.getCode({ address: a })).slice(0, 100));
}
const sel = async (a) => [...new Set([...((await pub.getCode({ address: a })) ?? "").matchAll(/63([0-9a-f]{8})(?=14|11|81|80)/g)].map((m) => m[1]))];
const impl = "0x" + (await pub.getCode({ address: "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac" })).slice(22, 62);
const cimpl = await pub.getCode({ address: "0x78688be7f30a2c57614ea3ac62ad48bcc8c69806" });
console.log("token impl", impl, (await sel(impl)).join(" ")); console.log("composite code", cimpl.length / 2, (await sel("0x78688be7f30a2c57614ea3ac62ad48bcc8c69806")).join(" "));
