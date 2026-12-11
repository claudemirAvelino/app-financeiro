import { z } from "zod";
import { authenticateMcp, origin, resource, scope, noStore } from "@/lib/mcpAuth";
import { getAccounts, getCategories, getRecurrences, listTransactions, monthTotals, expensesByCategory, invoiceTotals, getBudgets, getGoals, fixedCardCosts } from "@/lib/queries";
import { isISODate, isMonth, todayISO } from "@/lib/dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const empty = {type:"object",properties:{},additionalProperties:false};
const annotations = {readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const tools = [
  {name:"finance_context",title:"Contas e custos fixos",description:"Consulta contas, saldos, categorias, recorrências, orçamentos e metas. Valores em centavos BRL.",inputSchema:empty,annotations},
  {name:"finance_transactions",title:"Consultar lançamentos",description:"Lista receitas, despesas e transferências registradas num intervalo inclusivo; até 100 por página de datas. Se truncated=true, divida o intervalo antes de calcular totais.",inputSchema:{type:"object",properties:{from:{type:"string",description:"AAAA-MM-DD"},to:{type:"string",description:"AAAA-MM-DD"},type:{type:"string",enum:["income","expense","transfer"]},status:{type:"string",enum:["paid","pending"]}},required:["from","to"],additionalProperties:false},annotations},
  {name:"finance_month",title:"Resumo mensal",description:"Totais de receitas e despesas (incluindo pendentes), gastos por categoria, custos fixos no cartão e faturas existentes no mês. Transferências não entram nos totais de receitas/despesas.",inputSchema:{type:"object",properties:{month:{type:"string",description:"AAAA-MM"}},required:["month"],additionalProperties:false},annotations},
];
const dates=z.object({from:z.string().refine(isISODate),to:z.string().refine(isISODate),type:z.enum(["income","expense","transfer"]).optional(),status:z.enum(["paid","pending"]).optional()}).strict().refine(x=>x.from<=x.to);
const monthArg=z.object({month:z.string().refine(isMonth)}).strict();
function response(body:unknown,status=200){return Response.json(body,{status,headers:noStore});}
function unauthorized(){return new Response(null,{status:401,headers:{...noStore,"WWW-Authenticate":'Bearer resource_metadata="'+origin+'/.well-known/oauth-protected-resource/api/mcp", scope="'+scope+'"'}});}
function allowedOrigin(req:Request){const o=req.headers.get("origin");return !o || o===origin || o==="https://chatgpt.com" || o==="https://chat.openai.com";}
export async function GET(){return new Response(null,{status:405,headers:{...noStore,Allow:"POST"}});}
export async function POST(request:Request){
  if(!allowedOrigin(request)) return response({error:"forbidden"},403);
  const auth=await authenticateMcp(request);
  if(!auth) return unauthorized();
  let raw:unknown;
  try{raw=await request.json();}catch{return response({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}},400);}
  const p=z.object({jsonrpc:z.literal("2.0"),id:z.union([z.string(),z.number()]).optional(),method:z.string(),params:z.unknown().optional()}).safeParse(raw);
  if(!p.success)return response({jsonrpc:"2.0",id:null,error:{code:-32600,message:"Invalid Request"}},400);
  const {id,method,params}=p.data;
  if(id===undefined)return new Response(null,{status:202,headers:noStore});
  const ok=(result:unknown)=>response({jsonrpc:"2.0",id,result});
  const fail=(code:number,message:string)=>response({jsonrpc:"2.0",id,error:{code,message}});
  const hid=auth.householdId;
  if(method==="initialize"){
    const v=z.object({protocolVersion:z.string()}).safeParse(params);
    const requested=v.success?v.data.protocolVersion:"";
    return ok({protocolVersion:["2025-03-26","2025-06-18","2025-11-25"].includes(requested)?requested:"2025-11-25",capabilities:{tools:{}},serverInfo:{name:"meu-financeiro",version:"1.0.0"}});
  }
  if(method==="ping")return ok({});
  if(method==="tools/list")return ok({tools});
  if(method!=="tools/call")return fail(-32601,"Method not found");
  const call=z.object({name:z.string(),arguments:z.unknown().optional()}).safeParse(params);
  if(!call.success)return fail(-32602,"Invalid params");
  const args=call.data.arguments??{};
  let data:unknown;
  try{
    if(call.data.name==="finance_context"){
      if(!z.object({}).strict().safeParse(args).success)return fail(-32602,"Invalid params");
      const [accounts,categories,recurrences,budgets,goals]=await Promise.all([getAccounts(hid),getCategories(hid),getRecurrences(hid),getBudgets(hid),getGoals(hid)]);
      data={today:todayISO(),currency:"BRL",unit:"centavos",accounts:accounts.map(a=>({id:a.id,name:a.name,type:a.type,balanceCents:a.balance,archived:a.archived,closingDay:a.closingDay,dueDay:a.dueDay,creditLimitCents:a.creditLimit})),categories:categories.map(c=>({id:c.id,name:c.name,kind:c.kind})),recurrences:recurrences.map(r=>({description:r.description,type:r.type,amountCents:r.amount,frequency:r.frequency,startDate:r.startDate,endDate:r.endDate,account:r.accountName,category:r.categoryName})),budgets:budgets.map(b=>({categoryId:b.categoryId,amountCents:b.amount})),goals:goals.map(g=>({name:g.name,targetCents:g.targetAmount,savedCents:g.savedAmount,deadline:g.deadline}))};
    }else if(call.data.name==="finance_transactions"){
      const f=dates.safeParse(args);if(!f.success)return fail(-32602,"Datas ou filtros inválidos");
      const rows=await listTransactions(hid,{...f.data,limit:101});
      data={...f.data,truncated:rows.length>100,unit:"centavos",transactions:rows.slice(0,100).map(t=>({id:t.id,date:t.date,type:t.type,amountCents:t.amount,description:t.description,paid:t.paid,bill:t.bill,account:t.accountName,toAccount:t.toAccountName,category:t.categoryName,invoiceMonth:t.invoiceMonth,installmentNumber:t.installmentNumber,installmentTotal:t.installmentTotal}))};
    }else if(call.data.name==="finance_month"){
      const f=monthArg.safeParse(args);if(!f.success)return fail(-32602,"Mês inválido");
      const m=f.data.month;
      const [totals,categories,invoices,fixed,accounts]=await Promise.all([monthTotals(hid,m),expensesByCategory(hid,m),invoiceTotals(hid,{month:m}),fixedCardCosts(hid,m),getAccounts(hid)]);
      data={month:m,unit:"centavos",totals,categories,invoices:invoices.map(i=>({...i,card:accounts.find(a=>a.id===i.cardId)?.name??null})),fixedCardCosts:fixed,includesPending:true,projection:false};
    }else return fail(-32602,"Unknown tool");
    return ok({content:[{type:"text",text:JSON.stringify(data)}]});
  }catch{return ok({isError:true,content:[{type:"text",text:"Não foi possível consultar os dados. Tente novamente."}]});}
}
