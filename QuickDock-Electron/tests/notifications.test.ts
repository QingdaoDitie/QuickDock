import { test } from 'node:test'
import assert from 'node:assert/strict'
import {WeatherChanges} from '../src/main/widgets/notifications'
import {parseXiaomi} from '../src/main/widgets/xiaomi'
import {Machine} from '../src/main/dock/machine'
import {defaults} from '../src/shared/prefs'
const p={...defaults,weather:true,weatherSource:'xiaomi' as const}
const time='2026-12-27T11:00:00+08:00'
const now=Date.parse(time)
const sample=(code:string)=>parseXiaomi({
  current:{pubTime:time,weather:code,temperature:{value:'12'},wind:{speed:{value:'4'}},humidity:{value:'75'}},
  forecastDaily:{temperature:{value:[{from:'12',to:'8'}]},weather:{value:[{from:code,to:code}]},sunRiseSet:{value:[{from:time,to:time}]}},
  alerts:[{alertId:'a1',title:'测试预警',detail:'测试详情',pubTime:time},{alertId:'expired',title:'历史预警',pubTime:'2026-12-24T10:10:00+08:00'}],
  minutely:{precipitation:{status:0,shortDescription:'两小时内可能下雨',value:[0,0.5],pubTime:time}}
})
test('短临降水与预警独立去重，不弹旧预警、已过期预警或缓存',()=>{
 const model=new WeatherChanges()
 const w=sample('0')
 assert.deepEqual(model.update(p,{...w,stale:true},now),[])
 assert.deepEqual(model.update(p,w,now),['测试预警','北京 · 两小时内可能下雨'])
 assert.deepEqual(model.update(p,w,now+1000),[])
 assert.deepEqual(model.update(p,{...w,alerts:[{id:'ended',title:'已结束',time,expires:time,detail:''}]},now+2000),[])
 assert.deepEqual(new WeatherChanges().update({...p,weatherAlerts:false,rainChanges:false},w,now),[])
})
test('降雨开始、雨势变化和雨停只提示一次，更换城市后不串状态',()=>{
 const m=new WeatherChanges()
 const read=(code:string,city=p)=>m.update(city,{...sample(code),alerts:[],rainSoon:false},now)
 assert.deepEqual(read('1'),[])
 assert.match(read('7')[0],/小雨/)
 assert.deepEqual(read('7'),[])
 assert.match(read('9')[0],/转为大雨/)
 assert.match(read('0')[0],/降雨已停/)
 assert.deepEqual(read('0'),[])
 read('7')
 assert.deepEqual(read('0',{...p,lat:22}),[])
})
test('Open-Meteo 降雨变化不混入小米预警',()=>{
 const m=new WeatherChanges()
 const w={...sample('0'),source:'openmeteo' as const,code:61,rainSoon:false}
 assert.deepEqual(m.update({...defaults,weather:true},w,now),['北京 · 当前有小雨'])
 assert.deepEqual(m.update({...defaults,weather:true},{...w,code:3},now),['北京 · 降雨已停'])
})
test('拖动停留 120ms 唤出，离开后收起，全屏时拦截',()=>{
 const m=new Machine()
 const tick=(t:number,block=false)=>m.tick(t,{x:t,y:0},true,true,block,500,true)
 assert.equal(tick(0),false)
 assert.equal(tick(90),false)
 assert.equal(tick(125),true)
 assert.ok(m.tick(200,{x:20,y:14},false,false,false))
 assert.equal(m.tick(610,{x:20,y:70},false,false,false),false)
 assert.equal(tick(660,true),false)
 assert.equal(tick(940,true),false)
 assert.equal(tick(950),false)
 assert.equal(tick(1100),true)
})
