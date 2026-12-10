import fs from 'fs';import XLSX from 'xlsx';
import {regionAoa, segmentAoa} from './regions.mjs';
const fmtT=ts=>ts?new Date((ts+8*3600)*1000).toISOString().replace('T',' ').slice(0,19):'';
export const COLS={
 addresses:[['address','地址'],['referrer','上级'],['bindTime','绑定时间(北京时间 UTC+8)',fmtT],['directCount','直推人数'],['directActive','直推有效(已入金)'],['teamCount','伞下总人数'],['personalUsdt','个人业绩(USDT)'],['personalSubUsdt','个人认购(USDT)'],['personalNodeUsdt','个人购买股东(USDT)'],['teamUsdt','伞下业绩(USDT)'],['teamSubUsdt','伞下认购(USDT)'],['teamNodeUsdt','伞下购买股东(USDT)'],['personalNodeCount','个人股东(个)'],['selfNodeCount','本人股东(个)'],['teamNodeCount','伞下股东(个,不含本人)'],['umbrellaNodeCount','伞下股东合计(个,含本人)'],['personalWithdraw','个人已领U'],['teamWithdraw','伞下已领U'],['personalPendingUsdt','个人待领取(USDT)'],['teamPendingUsdt','伞下待领取(USDT)'],['tpReceived','个人已领TP'],['teamTpReceived','伞下已领TP'],['personalPendingTp','个人待领取TP'],['teamPendingTp','伞下待领取TP'],['personalLockedTp','个人尚未释放TP'],['refRewardAccrued','推荐奖励累计(事件,USDT)']],
 transactions:[['time','时间(北京时间 UTC+8)',fmtT],['typeCn','类型'],['address','地址'],['amount','数量'],['token','币种'],['orderId','订单号'],['usdtAmount','成交USDT'],['refundUsdt','取消退款USDT'],['byAdmin','管理员取消'],['from','来源合约'],['counterparty','上级/对手方'],['block','区块'],['tx','交易哈希']],
 daily:[['period','日期(北京时间 UTC+8)'],['subUsdt','认购USDT'],['subCount','认购笔数'],['nodeUsdt','购买股东USDT'],['binds','新增绑定'],['tpOut','已领TP'],['usdtOut','已领U'],['foundationUsdt','转入基金会USDT']],
};
export function toAoa(kind,rows){const c=COLS[kind];return [c.map(x=>x[1]),...rows.map(r=>c.map(([k,,f])=>f?f(r[k]):(r[k]??'')))];}
export function csv(kind,rows){return '\ufeff'+toAoa(kind,rows).map(r=>r.map(v=>{v=String(v);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}).join(',')).join('\n');}
export function xlsx(sheets){const wb=XLSX.utils.book_new();for(const [name,kind,rows] of sheets){XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(toAoa(kind,rows)),name);}return XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true});}
export function summaryAoa(s){const b=s.buyOrderStats||{};const L=[['数据截止区块',s.dataCutBlock],['数据截止时间(北京时间 UTC+8)',fmtT(s.dataCutTime)],['求购订单总数',b.total||0],['求购未成交挂单',b.open||0],['求购部分成交仍挂单',b.partial||0],['求购已成交',b.filled||0],['求购已取消',b.cancelled||0],['总业绩USDT(认购+购买股东)',s.totalUsdt],['认购USDT',s.subUsdt],['认购笔数',s.subCount],['认购地址数',s.subscribers],['购买股东USDT',s.nodeUsdt],['购买股东笔数',s.nodeCount],['注册(绑定)地址数',s.registered],['已领TP',s.tpDelivered],['其中认购领取',s.tpDeliveredSub],['其中赠送领取',s.tpDeliveredBind],['其中求购市场',(s.tpDelivered||0)-(s.tpDeliveredSub||0)-(s.tpDeliveredBind||0)],['已领U',s.usdtWithdrawn],['其中直推奖励',s.usdtWithdrawnBind],['其中推荐奖励领取',s.usdtWithdrawnSub],['其中求购市场',(s.usdtWithdrawn||0)-(s.usdtWithdrawnSub||0)-(s.usdtWithdrawnBind||0)],['USDT待领取',s.pendingUsdt],['USDT待领取地址数',s.pendingUsdtCount],['较今日北京00:00待领取变动',s.pendingUsdtDelta],['TP待领取',s.pendingTp],['其中认购合约待领取TP',s.pendingTpSub],['其中赠送待领取TP',s.pendingTpGift],['赠送尚未释放TP',s.lockedTpGift],['提现合约(0x9f34)转出笔数',s.wdContractOutflows],['转入基金会USDT',s.foundationUsdt]];return [['指标','数值'],...L];}
function csvAoa(aoa){return '\ufeff'+aoa.map(r=>r.map(v=>{v=String(v??'');return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}).join(',')).join('\n')}
function checksumAoa(cs, title){
  if(!cs) return [[title],['（无）']];
  return [[title],['指标','数值'],
    ['总业绩USDT',cs.totalUsdt],['名单独立业绩合计',cs.listedIndepUsdt],['根地址个人业绩',cs.rootPersonalUsdt],
    ['名单+根个人',cs.listedPlusRootUsdt],['名单+根个人=总业绩',cs.listedPlusRootEqualsTotal?'是':'否'],
    ['名单外业绩',cs.outsideUsdt],['校验合计(名单+根个人+名单外)',cs.reconciledUsdt],
    ['总注册',cs.totalRegs],['名单独立注册',cs.listedIndepRegs],['名单外注册',cs.outsideRegs],['校验注册',cs.reconciledRegs],
    ['总已领U',cs.totalWithdraw],['名单独立已领U',cs.listedIndepWithdraw],['校验已领U',cs.reconciledWithdraw],
    ['总已领TP',cs.totalTp],['名单独立已领TP',cs.listedIndepTp],['校验已领TP',cs.reconciledTp],
    ['总待领取USDT',cs.totalPendingUsdt??cs.pendingUsdt],['名单独立待领取USDT',cs.listedIndepPendingUsdt],['校验待领取USDT',cs.reconciledPendingUsdt],
    ['总待领取TP',cs.totalPendingTp??cs.pendingTp],['名单独立待领取TP',cs.listedIndepPendingTp],['校验待领取TP',cs.reconciledPendingTp],
    ['校验通过',cs.ok?'是':'否']];
}
export function writeAll(db){
  fs.writeFileSync('exports/addresses.csv',csv('addresses',db.rows));
  fs.writeFileSync('exports/transactions.csv',csv('transactions',db.tx));
  fs.writeFileSync('exports/daily.csv',csv('daily',db.daily));
  const R=db.regions;
  if(R){
    fs.writeFileSync('exports/regions.csv',csvAoa(regionAoa(R.rows)));
    fs.writeFileSync('exports/regions-today.csv',csvAoa(regionAoa(R.rows,{period:true})));
    fs.writeFileSync('exports/regions-segments.csv',csvAoa(segmentAoa(R.segments)));
  }
  const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(summaryAoa(db.summary)),'汇总');
  for(const [n,k,r] of [['地址伞下统计','addresses',db.rows],['交易明细','transactions',db.tx],['每日统计','daily',db.daily]])XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(toAoa(k,r)),n);
  if(R){
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(segmentAoa(R.segments)),'大区分段');
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(regionAoa(R.rows)),'大区名单');
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(segmentAoa(R.segments,{period:true})),'大区今日分段');
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(regionAoa(R.rows,{period:true})),'大区今日名单');
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(checksumAoa(R.checksum,'实时累计校验')),'大区校验');
  }
  fs.writeFileSync('exports/tp_dashboard.xlsx',XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true}));
}
