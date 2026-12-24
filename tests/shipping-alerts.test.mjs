import test from 'node:test';
import assert from 'node:assert/strict';
import {deadline,deadlineAlertLevel,stageAlertLevel,orderAlertLevel} from '../workflow.js';

test('express production and delivery, warehouse shipping and delivery turn red on day three',()=>{
  for(const [shipping_mode,steps] of [
    ['domestic_express',['production','production_shipping','delivery']],
    ['overseas_warehouse',['ready_to_ship','shipping_selection','tracking','delivery']]
  ]){
    for(const current_step of steps){
      for(const [days,color] of [[0,'normal'],[1,'yellow'],[2,'yellow'],[3,'red'],[7,'red']]){
        const row={shipping_mode,current_step,step_deadline:deadline(-days)};
        assert.equal(stageAlertLevel(row),color);
        assert.equal(orderAlertLevel(row),color);
      }
    }
  }
});

test('factory deadlines and overall production deadline use the same express threshold',()=>{
  const start=new Date();
  start.setDate(start.getDate()-13);
  const order_date=[start.getFullYear(),String(start.getMonth()+1).padStart(2,'0'),String(start.getDate()).padStart(2,'0')].join('-');
  const order={shipping_mode:'domestic_express',order_date,current_step:'production',step_deadline:deadline(1)};
  assert.equal(stageAlertLevel(order),'normal');
  assert.equal(orderAlertLevel(order),'red');
  assert.equal(deadlineAlertLevel({...order,current_step:'batch_shipping'},deadline(-3),'production'),'red');
});

test('效果图下单三天到期，次日直接标红，不经过黄色',t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date(2026,11,5,12).getTime()});
  for(const shipping_mode of [null,'domestic_express','domestic_sea','air_freight','overseas_warehouse']){
    for(const [days,color] of [[-1,'normal'],[0,'normal'],[1,'red'],[2,'red'],[7,'red'],[8,'red']]){
      const order={current_step:'rendering',shipping_mode,step_deadline:deadline(-days)};
      assert.equal(stageAlertLevel(order),color);
      assert.equal(orderAlertLevel(order),color);
    }
    const order={current_step:'rendering',shipping_mode,step_deadline:null};
    assert.equal(orderAlertLevel({...order,order_date:'2026-12-02'}),'normal');
    assert.equal(orderAlertLevel({...order,order_date:'2026-12-01'}),'red');
  }
});

test('other steps still turn red on day eight',()=>{
  for(const [shipping_mode,current_step] of [['domestic_express','tracking'],['domestic_sea','production'],['air_freight','delivery'],['overseas_warehouse','production']]){
    assert.equal(stageAlertLevel({shipping_mode,current_step,step_deadline:deadline(-7)}),'yellow');
    assert.equal(stageAlertLevel({shipping_mode,current_step,step_deadline:deadline(-8)}),'red');
  }
});
