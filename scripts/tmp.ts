import { Connection } from "@solana/web3.js"; import { listMarkets, COINS } from "../client/index.ts";
const c = new Connection("https://devnet-tee.magicblock.app","confirmed");
const ms = (await listMarkets(c)).filter(m=>m.receiptsOk).slice(0,7);
let shown=false;
const get=async(s:string)=>(await (await fetch(c.rpcEndpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getTransaction",params:[s,{encoding:"json",commitment:"confirmed",maxSupportedTransactionVersion:0}]})})).json()).result;
for (const m of ms) { const sigs = await c.getSignaturesForAddress(m.address,{limit:300}); const b:Record<string,Record<number,number>>={open:{},locked:{}};
 for (const s of sigs.slice(0,260).filter((_,i)=>i%4==0)) { const x=await get(s.signature); if(!x) continue; const cu=x.meta.computeUnitsConsumed; const k= s.slot<m.lockSlot?"open":s.slot>m.lockSlot?"locked":"lock"; if(!shown&&k==="locked"){shown=true;console.log(JSON.stringify(x).slice(0,1500));} if(b[k]) b[k][cu]=(b[k][cu]??0)+1; }
 console.log(COINS[m.revealedCoin].symbol,m.revealedSide?"down":"up",m.revealedTargetBps,JSON.stringify(b)); }
process.exit(0);
