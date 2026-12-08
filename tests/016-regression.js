"use strict";

// В консоли открытого index.html выполните содержимое этого файла, затем:
// runBudget016Checks(Budget)
// Проверки используют отдельное хранилище в памяти и не меняют ваш бюджет.
function runBudget016Checks(B) {
  const results=[];
  const equal=(actual,expected)=>{
    if(JSON.stringify(actual)!==JSON.stringify(expected))throw new Error(`Ожидалось ${JSON.stringify(expected)}, получено ${JSON.stringify(actual)}`);
  };
  const rejects=action=>{let rejected=false;try{action();}catch{rejected=true;}if(!rejected)throw new Error('Ожидался отказ операции.');};
  const check=(name,action)=>{try{action();results.push({name,passed:true});}catch(error){results.push({name,passed:false,error:error.message});}};
  const fixture=()=>{
    const state=B.empty();
    state.accounts[0].initial=40000200;
    state.accounts.push({id:'savings',name:'Накопления',initial:20000100});
    state.assets.push({id:'asset',name:'Инвестиция'});
    state.goals.push({id:'goal',name:'Цель',account:'savings',target:30000000,initial:20000100,startDate:'2026-01-01',createdAt:50});
    state.operations.push({id:'buy',type:'buy',account:'general',asset:'asset',cents:30000100,date:'2026-01-01',createdAt:100,participant:'viktor',comment:''});
    return B.validate(state);
  };
  const divorce=state=>{
    const category=B.categories.find(c=>B.isDivorce({type:'expense',category:c.name}));
    return B.add(state,{type:'expense',category:category.name,subcategory:category.items[0],priority:B.priorities[0],account:'general',date:'2026-01-02',comment:''});
  };
  const storage=()=>{
    const data=new Map();
    return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};
  };
  check('Пересчёт не меняет исходные списания и остатки',()=>{
    const state=divorce(fixture()),original=JSON.stringify(state),next=B.recalculateDivision(state,state.operations[0].id);
    equal(next,state);equal(JSON.stringify(state),original);
  });
  check('Пересчёт учитывает изменение более раннего дохода',()=>{
    let state=divorce(fixture());const id=state.operations[0].id;
    state=B.add(state,{type:'income',category:B.incomeCategories[0].name,subcategory:B.incomeCategories[0].items[0],account:'general',date:'2026-01-01',cents:200000,comment:''});
    const next=B.recalculateDivision(state,id);
    equal(next.operations.find(o=>o.id===id).cents,30100300);
    equal(B.snapshot(next).accounts.general,5100000);
  });
  check('Удаление возвращает деньги, инвестиции и накопления цели',()=>{
    const original=fixture(),state=divorce(original),next=B.removeOperation(state,state.operations[0].id);
    equal(B.snapshot(next),B.snapshot(original));equal(next.operations,original.operations);
  });
  check('Нечётные тенге округляются вверх отдельно по источникам',()=>{
    const state=divorce(fixture()),op=state.operations[0],balances=B.snapshot(state);
    equal(op.cents,30000300);
    equal(op.division.accounts,[{id:'general',cents:5000100},{id:'savings',cents:10000100}]);
    equal(op.division.assets,[{id:'asset',cents:15000100}]);
    equal(balances.accounts,{general:5000000,savings:10000000});
    equal(balances.assets.asset,15000000);equal(balances.goals.goal,10000000);
  });
  check('Нулевые и отрицательные остатки не списываются',()=>{
    const state=B.empty();state.accounts[0].initial=-100;state.accounts.push({id:'zero',name:'Общий',initial:0});
    equal(B.divisionPlan(state,'2026-01-02').cents,0);rejects(()=>divorce(state));
  });
  check('Повторная запись списывает половину оставшегося',()=>{
    const state=divorce(divorce(fixture()));equal(state.operations[0].cents,15000000);
    equal(B.snapshot(state).goals.goal,5000000);
  });
  check('Ошибка записи оставляет сохранённый бюджет прежним',()=>{
    const memory=storage(),state=fixture();B.commit(memory,state);const raw=memory.getItem(B.KEY);
    rejects(()=>B.commit({...memory,setItem:()=>{throw new Error('QuotaExceededError');}},divorce(state)));
    equal(memory.getItem(B.KEY),raw);equal(B.load(memory),state);
    B.commit(memory,divorce(state));equal(B.load(memory).operations.length,2);
  });
  check('Загрузка не повторяет списание',()=>{
    const memory=storage(),state=divorce(fixture());B.commit(memory,state);
    const raw=memory.getItem(B.KEY);equal(B.snapshot(B.load(memory)),B.snapshot(state));
    equal(B.load(memory),state);equal(memory.getItem(B.KEY),raw);
  });
  check('Пересчёт и удаление сохраняются при повторной загрузке',()=>{
    const memory=storage(),state=divorce(fixture()),id=state.operations[0].id;
    const recalculated=B.recalculateDivision(state,id);B.commit(memory,recalculated);equal(B.load(memory),recalculated);
    const removed=B.removeOperation(B.load(memory),id);B.commit(memory,removed);equal(B.load(memory),fixture());
  });
  check('Пересчёт отсутствующей записи отклоняется без изменения бюджета',()=>{
    const state=fixture(),original=JSON.stringify(state);
    rejects(()=>B.recalculateDivision(state,'missing'));equal(JSON.stringify(state),original);
  });
  check('Траты за месяц дают 870 500 ₸ и сохраняются при загрузке',()=>{
    const category=B.categories.find(c=>!B.isDivorce({type:'expense',category:c.name}));let state=B.empty();
    for(const amount of ['500000','200500','170000'])state=B.add(state,{type:'expense',category:category.name,subcategory:category.items[0],priority:B.priorities[0],account:'general',date:'2026-01-02',cents:B.amount(amount),comment:''});
    const memory=storage();B.commit(memory,state);equal(B.stats(B.load(memory).operations).expense,87050000);
    equal(B.money(87050000).replace(/[\u00a0\u202f]/g,' '),'870 500 ₸');
  });
  check('Пустые и неверные суммы отклоняются',()=>{
    for(const value of ['', ' ', 'abc', 'NaN', '0', '-1', '1.5'])equal(B.amount(value),null);
  });
  return results;
}
