import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/lib/table-account.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports});
const row=(total,paid=false,open=true)=>({order_type:"table",status:"delivered",payment_status:paid?"paid":"pending",table_account_open:open,total});
test("table balance uses integer cents so exact cash covers decimal orders",()=>{
 const totals=exports.tableAccountTotals([row(.1),row(.2),row(.6,true),row(100,true,false)]);
 assert.equal(totals.total,.9);assert.equal(totals.paid,.6);assert.equal(totals.due,.3);
 assert.equal(Number(totals.due.toFixed(2))>=totals.due,true);
});
test("delivered food stays visible until its visit closes and customers are identified",()=>{
 assert.equal(exports.belongsToOpenTableAccount(row(.6)),true);
 assert.equal(exports.belongsToOpenTableAccount(row(.6,false,false)),false);
 assert.equal(exports.tableOrderSource({...row(10,true),order_origin:"table_qr",customer_name:"Julia",notes:"Mesero: Falso"}),"Cliente por QR · Julia");
});
