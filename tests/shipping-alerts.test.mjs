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

test('other steps still turn red on day eight',()=>{
  for(const [shipping_mode,current_step] of [['domestic_express','tracking'],['domestic_express','rendering'],['domestic_sea','production'],['air_freight','delivery'],['overseas_warehouse','production']]){
    assert.equal(stageAlertLevel({shipping_mode,current_step,step_deadline:deadline(-7)}),'yellow');
    assert.equal(stageAlertLevel({shipping_mode,current_step,step_deadline:deadline(-8)}),'red');
  }
});
