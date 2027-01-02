"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {bridgeStaffContext,bridgeCapabilityState}=require("../src/bridge/capabilities");
test("Bridge staff context enforces every MFA, HQ section and scope boundary",()=>{
 const now=1700000000,b={market:"market",organization:"org",acr:"mfa",zones:["zone"],tenants:["tenant"]};
 const d={sub:"staff",sid:"session",mfa_at:now-1,role:"viewer",sections:[{s:"customers",m:"VIEW"}],scope:{market:["market"],organization:["org"],zone:["zone"],tenant:["tenant"]}};
 const denied=(delegation,bridge,options,reason)=>assert.throws(()=>bridgeStaffContext(delegation,bridge,now,options),e=>e.reason===reason);
 denied(null,b,{},"DELEGATION_REQUIRED");
 for(const mfa_at of [undefined,null,0,1.5,now+6,now-301])denied({...d,mfa_at},b,{},"RECENT_MFA_REQUIRED");
 denied({...d,mfa_at:now-31},{...b,mfaMaxAgeSeconds:30},{},"RECENT_MFA_REQUIRED");
 denied({...d,mfa_at:now-301},{...b,mfaMaxAgeSeconds:999},{},"RECENT_MFA_REQUIRED");
 // Permissions come only from HQ sections: no sections, unknown sections or modes grant nothing.
 for(const sections of [undefined,null,[],"customers",[{s:"unknown",m:"EDIT"}],[{s:"customers",m:"ADMIN"}],[{s:"customers"}],[null]])denied({...d,sections},b,{},"SECTION_NOT_GRANTED");
 // The HQ product grant role never decides anything.
 for(const role of [null,"","SUPER","__proto__"])assert.equal(bridgeStaffContext({...d,role},b,now).role,"hq_staff");
 for(const scope of [null,{}, {market:"market"},{market:["other"]},{market:["market"],organization:"org"},{market:["market"],organization:["other"]}])denied({...d,scope},b,{},"SCOPE_NOT_GRANTED");
 for(const options of [{zone:"zone"},{tenant:"tenant"},{zone:null,tenant:"tenant"}])denied(d,b,options,"ZONE_AND_TENANT_REQUIRED");
 denied({...d,scope:{...d.scope,zone:null}},b,{zone:"zone",tenant:"tenant"},"ZONE_NOT_GRANTED");
 denied({...d,scope:{...d.scope,zone:["other"]}},b,{zone:"zone",tenant:"tenant"},"ZONE_NOT_GRANTED");
 denied({...d,scope:{...d.scope,tenant:null}},b,{zone:"zone",tenant:"tenant"},"TENANT_NOT_GRANTED");
 denied({...d,scope:{...d.scope,tenant:["other"]}},b,{zone:"zone",tenant:"tenant"},"TENANT_NOT_GRANTED");
 denied(d,{...b,zones:undefined},{zone:"zone",tenant:"tenant"},"ZONE_NOT_ENROLLED");
 denied(d,{...b,tenants:undefined},{zone:"zone",tenant:"tenant"},"TENANT_NOT_ENROLLED");
 const ctx=bridgeStaffContext(d,b,now,{zone:"zone",tenant:"tenant"});
 const {permissions,...rest}=ctx;
 assert.deepEqual(rest,{sub:"staff",sessionId:"session",authTime:now-1,acr:"mfa",role:"hq_staff",market:"market",organization:"org",zone:"zone",tenant:"tenant"});
 assert.ok(permissions.includes("customer.resources.customers.read")||permissions.some(p=>p.startsWith("customer.")),"customers VIEW grants customer reads");
 assert.ok(!permissions.includes("customer.admin.command.execute"),"VIEW never grants commands");
 assert.ok(!permissions.some(p=>p.startsWith("wallet.")),"no permission outside the granted section");
 assert.equal(bridgeStaffContext({...d,mfa_at:now+3},b,now).authTime,now);
 const liveNow=Math.floor(Date.now()/1000);assert.equal(bridgeStaffContext({...d,mfa_at:liveNow},b).sub,"staff");
 for(const disabled of [undefined,null,false,{}, {enabled:false}])assert.equal(bridgeCapabilityState(disabled),"BLOCKED_DEPENDENCY");
 assert.equal(bridgeCapabilityState({enabled:true}),"READ_ONLY");
});
