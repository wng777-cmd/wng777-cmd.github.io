import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=(file)=>fs.readFileSync(path.join(root,file),'utf8');
const assert=(condition,message)=>{if(!condition)throw new Error(message);};

const quotation=read('quotation.html');
const priceScript=read('scripts/site-my27-price-table.js');
const priceContext={window:{}};
vm.createContext(priceContext);
vm.runInContext(priceScript,priceContext,{filename:'site-my27-price-table.js'});

const catalogSource=quotation.match(/const catalog=(\[.*?\]);const group=/s)?.[1];
assert(catalogSource,'견적 페이지 차량 목록을 읽을 수 없음');
const catalog=vm.runInNewContext(`(${catalogSource})`);
const prices=priceContext.window.volvoMy27Prices;
assert(Array.isArray(prices)&&prices.length,'MY27 가격표를 읽을 수 없음');

const updatedNetPrices={
  "ES90 Single Motor Extended Range Plus": 73840000,
  "ES90 Single Motor Extended Range Ultra (No Air Sus)": 81840000,
  "ES90 Single Motor Extended Range Ultra": 84840000,
  "ES90 Twin Motor Plus": 79600000,
  "ES90 Twin Motor Ultra (No Air Sus)": 88840000,
  "ES90 Twin Motor Ultra": 91840000,
  "ES90 Twin Motor Performance Ultra": 96840000,
  "EX30 Single Motor Extended Range Core": 39910000,
  "EX30 Single Motor Extended Range Ultra": 44790000,
  "EX30CC Twin Motor Performance Ultra": 48120000
};
for(const [model,net] of Object.entries(updatedNetPrices)){
 const row=prices.find(entry=>entry[1]===model);
 assert(row&&row[2]-(row[5]||0)===net,model+" 적용 가격 불일치");
 assert(catalog.some(entry=>entry[0]===model&&entry[1]===row[2]),model+" 견적 차량 기준가격 불일치");
}
assert(quotation.includes('estimate.netVehiclePrice!==currentRow[2]-(currentRow[5]||0)'), '구 가격 API 응답 차단 누락');
const ex30=[
  ['EX30 Single Motor Extended Range Core',41990000,2080000],
  ['EX30 Single Motor Extended Range Ultra',47125000,2335000],
  ['EX30CC Twin Motor Performance Ultra',50625000,2505000]
];

for(const [model,listPrice,discount] of ex30){
  assert(catalog.some(([name])=>name===model),`견적 차량 목록 누락: ${model}`);
  const row=prices.find((entry)=>entry[1]===model);
  assert(row,`MY27 가격표 누락: ${model}`);
  assert(row[2]===listPrice,`${model} 기준가격 불일치`);
  assert(row[5]===discount,`${model} 할인금액 불일치`);
}

assert(!quotation.includes('현재 전기차 할부 예상 견적은 EX30 Core에서 제공됩니다.'),'EX30 Core 전용 할부 제한 문구가 남아 있음');
assert(quotation.includes('https://volvo-quotation-api.wng777.workers.dev/quote'),'운영 견적 API 주소 누락');
assert(quotation.includes('bondStatus!=="excluded"'),'공채 제외 검증 누락');
assert(quotation.includes('product==="loan"&&Number($("net-price")'),'할부 최소 금융원금 검증 누락');

const online=process.argv.includes('--online');
if(online){
  const health=await fetch('https://volvo-quotation-api.wng777.workers.dev/health').then(async(response)=>({status:response.status,body:await response.json()}));
  assert(health.status===200,'견적 API 상태 확인 실패');
  assert(health.body.quotationReady===true,'견적 API가 계산 준비 상태가 아님');
  assert(health.body.privateDataReady===true,'비공개 금융자료 연결 상태가 아님');
  assert(health.body.bondPolicy==='excluded','공채 제외 정책 불일치');

  for(const [model,listPrice,discount] of ex30){
    for(const months of [36,48,60]){
      const response=await fetch('https://volvo-quotation-api.wng777.workers.dev/quote',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({model,year:2027,product:'loan',powertrain:'ev',months,downPayment:0})
      });
      const quote=await response.json();
      assert(response.status===200,`${model} ${months}개월 할부 응답 오류: ${response.status}`);
      assert(quote.verified===true&&quote.complete===true,`${model} ${months}개월 검증 완료 표식 누락`);
      assert(quote.product==='할부',`${model} ${months}개월 상품명 오류`);
      assert(quote.vehicle===model,`${model} ${months}개월 차량명 오류`);
      assert(quote.vehiclePrice===listPrice,`${model} ${months}개월 기준가격 오류`);
      assert(quote.discount===discount,`${model} ${months}개월 할인금액 오류`);
      assert(quote.netVehiclePrice===listPrice-discount,`${model} ${months}개월 적용 차량 가격 오류`);
      assert(quote.bondStatus==='excluded',`${model} ${months}개월 공채 제외 표식 누락`);
      assert(Number.isSafeInteger(quote.monthly)&&quote.monthly>0,`${model} ${months}개월 월 납입금 오류`);
      assert(Array.isArray(quote.items)&&quote.items.some((item)=>item.label==='취득세'),`${model} ${months}개월 취득세 누락`);
    }
  }
}

console.log(`견적기 무결성 검사 통과: EX30 3개 트림${online?' · 36/48/60개월 운영 API':' · 화면/가격표'}`);
