import { clientId, redirectUri, resource, exchange, refreshGrant, json } from "@/lib/mcpAuth";
export async function POST(request: Request) {
  const p=new URLSearchParams(await request.text());
  if(p.get("client_id")!==clientId || !redirectUri()) return json({error:"invalid_client"},400);
  if(p.has("resource") && p.get("resource")!==resource) return json({error:"invalid_target"},400);
  let result=null;
  if(p.get("grant_type")==="authorization_code"){
    const code=p.get("code")??"",verifier=p.get("code_verifier")??"";
    if(p.get("redirect_uri")!==redirectUri() || !/^[A-Za-z0-9_-]{43}$/.test(code) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return json({error:"invalid_grant"},400);
    result=await exchange(code,verifier);
  } else if(p.get("grant_type")==="refresh_token"){
    const token=p.get("refresh_token")??"";
    if(!/^mcp_[A-Za-z0-9_-]{43}$/.test(token)) return json({error:"invalid_grant"},400);
    result=await refreshGrant(token);
  } else return json({error:"unsupported_grant_type"},400);
  return result?json(result):json({error:"invalid_grant"},400);
}
