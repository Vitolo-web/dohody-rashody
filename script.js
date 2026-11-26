"use strict";

// Общая модель: целые сотые, проверка связей и атомарное сохранение.
const createBudgetModel = function(categories, priorities) {
  const KEY = 'viktor-budget-v2';
  const incomeCategories = [
    {name:'Основной доход',items:['Зарплата','Премии','Надбавки']},
    {name:'Дополнительный доход',items:['Подработка','Фриланс','Оказание услуг']},
    {name:'Пассивный доход',items:['Проценты по депозитам','Дивиденды','Купоны по облигациям','Прибыль от продажи акций','Сдача в аренду жилья','Сдача в аренду другой недвижимости']}
  ];
  const types = {expense:'Расход',income:'Доход',transfer:'Перевод между своими счетами',save:'Пополнение накоплений',withdraw:'Снятие накоплений',borrow:'Получение кредита или займа',repay:'Погашение основного долга',lend:'Выдача займа',collect:'Возврат выданного займа',buy:'Покупка инвестиций',sell:'Продажа инвестиций'};
  const transfers = ['transfer','save','withdraw'];
  const incoming = ['income','borrow','collect','sell'];
  const outgoing = ['expense','repay','lend','buy'];
  const fail = (text, field) => { const error = new Error(text); error.field = field; throw error; };
  const int = (value) => { if (!Number.isSafeInteger(value)) fail('Сумма слишком велика для точного расчёта.'); return value; };
  const sum = (values) => values.reduce((a,b) => int(a+b),0);
  const money = (value) => (value / 100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
  const percent = (value) => value.toLocaleString('ru-RU',{maximumFractionDigits:2}) + '%';
  const date = (value = new Date()) => `${String(value.getFullYear()).padStart(4,'0')}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`;
  const validDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000') && date(new Date(value+'T12:00:00')) === value;
  const shift = (value, days) => { const d = new Date(value+'T12:00:00'); d.setDate(d.getDate()+days); return date(d); };
  const displayDate = (value) => value.split('-').reverse().join('.');
  const amount = (text, zero=false, signed=false) => {
    const value = String(text).trim().replace(',','.');
    if (!(signed ? /^-?\d+(?:\.\d{1,2})?$/ : /^\d+(?:\.\d{1,2})?$/).test(value)) return null;
    const [whole,fraction=''] = value.replace('-','').split('.');
    const result = (Number(whole)*100 + Number(fraction.padEnd(2,'0'))) * (value.startsWith('-') ? -1 : 1);
    return Number.isSafeInteger(result) && (signed || (zero ? result>=0 : result>0)) ? result : null;
  };
  const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const timestamp = state => [...state.operations,...state.goals].reduce((latest,item)=>Math.max(latest,item.createdAt||0),Date.now()) + 1;
  const empty = () => ({version:2,accounts:[{id:'general',name:'Общий',initial:0}],debts:[],assets:[],goals:[],operations:[]});
  const suggested = (category, subcategory) => priorities[category.name === 'Продукты и питание' && ['Кафе','Рестораны','Доставка еды'].includes(subcategory) ? 2 : category.priority];
  const budgetEntries = (ops) => ops.flatMap(op => {
    if (['income','expense'].includes(op.type)) return [op];
    if (op.type === 'sell' && op.cents > op.cost) return [{...op,type:'income',cents:op.cents-op.cost,category:'Пассивный доход',subcategory:'Прибыль от продажи акций'}];
    return [];
  });
  const stats = (ops) => {
    const entries=budgetEntries(ops);
    const income=sum(entries.filter(o=>o.type==='income').map(o=>o.cents));
    const expense=sum(entries.filter(o=>o.type==='expense').map(o=>o.cents));
    const profit=sum(ops.filter(o=>o.type==='sell').map(o=>Math.max(0,o.cents-o.cost)));
    const loss=sum(ops.filter(o=>o.type==='sell').map(o=>Math.max(0,o.cost-o.cents)));
    return {income,expense,profit,loss,result:int(income-expense),adjusted:int(income-expense-loss),rate:income ? (income-expense)/income*100 : null};
  };
  const inRange = (op,from,to) => (!from || op.date>=from) && (!to || op.date<=to);
  const flow = (ops,account='') => {
    const ins=[],outs=[];
    for (const op of ops) {
      if (transfers.includes(op.type)) {
        if (account && op.account===account) outs.push(op.cents);
        if (account && op.to===account) ins.push(op.cents);
      } else if (!account || op.account===account) {
        if (incoming.includes(op.type)) ins.push(op.cents); else outs.push(op.cents);
      }
    }
    return {in:sum(ins),out:sum(outs)};
  };
  // Replaying by calendar date also validates backdated repayments and sales.
  const snapshot = (state, until='9999-12-31', exclusive=false) => {
    const accounts=Object.fromEntries(state.accounts.map(a=>[a.id,a.initial]));
    const debts=Object.fromEntries(state.debts.map(a=>[a.id,a.initial]));
    const assets=Object.fromEntries(state.assets.map(a=>[a.id,0]));
    const goals=Object.fromEntries(state.goals.map(a=>[a.id,0]));
    const reserved = id => sum(state.goals.filter(g=>g.account===id).map(g=>goals[g.id]));
    const allocations=state.goals.map(g=>({type:'allocation',date:g.startDate||'0001-01-01',createdAt:g.createdAt||0,goal:g.id,account:g.account,cents:g.initial}));
    const ordered=[...state.operations].reverse().concat(allocations).map((op,index)=>({op,index})).sort((a,b)=>a.op.date.localeCompare(b.op.date) || a.op.createdAt-b.op.createdAt || a.index-b.index);
    for (const {op} of ordered) {
      if (op.date>until || (exclusive && op.date===until)) continue;
      const g=op.goal && state.goals.find(g=>g.id===op.goal);
      if (op.type==='allocation') {
        if (op.cents>0 && int(reserved(op.account)+op.cents)>accounts[op.account]) fail('На счёте недостаточно свободных денег для начального распределения по целям.','initial');
        goals[g.id]=op.cents;
        continue;
      }
      if (g && g.startDate && op.date<g.startDate) fail('Операция с целью не может быть раньше создания цели.','date');
      if (['repay','collect'].includes(op.type) && debts[op.debt]<op.cents) fail('Погашение превышает остаток долга на дату операции.','amount');
      if (op.type==='sell' && assets[op.asset]<op.cost) fail('Себестоимость продажи превышает вложения на дату операции.','cost');
      if (g && op.type==='withdraw') {
        if (goals[g.id]<op.cents) fail('Снятие превышает накопления цели на дату операции.','amount');
        goals[g.id]=int(goals[g.id]-op.cents);
      }
      if (outgoing.includes(op.type) || transfers.includes(op.type)) {
        const after=int(accounts[op.account]-op.cents);
        if (reserved(op.account)>0 && after<reserved(op.account)) fail('Эти деньги закреплены за целями. Сначала снимите нужную сумму с цели.','amount');
        accounts[op.account]=after;
      } else accounts[op.account]=int(accounts[op.account]+op.cents);
      if (transfers.includes(op.type)) accounts[op.to]=int(accounts[op.to]+op.cents);
      if (g && op.type==='save') goals[g.id]=int(goals[g.id]+op.cents);
      if (['borrow','lend'].includes(op.type)) debts[op.debt]=int(debts[op.debt]+op.cents);
      if (['repay','collect'].includes(op.type)) debts[op.debt]=int(debts[op.debt]-op.cents);
      if (op.type==='buy') assets[op.asset]=int(assets[op.asset]+op.cents);
      if (op.type==='sell') assets[op.asset]=int(assets[op.asset]-op.cost);
    }
    sum(Object.values(accounts)); sum(Object.values(debts)); sum(Object.values(assets)); sum(Object.values(goals));
    return {accounts,debts,assets,goals};
  };
  const validate = (state) => {
    if (!state || state.version!==2 || !['accounts','debts','assets','goals','operations'].every(k=>Array.isArray(state[k]))) fail('Неверный формат данных бюджета.');
    const ids=new Set();
    for (const list of [state.accounts,state.debts,state.assets,state.goals,state.operations]) for (const item of list) {
      if (!item || typeof item.id!=='string' || !item.id || ids.has(item.id)) fail('Повреждён идентификатор записи.');
      ids.add(item.id);
    }
    const has = (list,id) => state[list].some(item=>item.id===id);
    for (const a of [...state.accounts,...state.debts,...state.assets,...state.goals]) if (typeof a.name!=='string' || !a.name.trim()) fail('Укажите название.','name');
    if (!state.accounts.length) fail('Добавьте счёт.');
    for (const a of state.accounts) int(a.initial);
    for (const d of state.debts) if (!['owe','owed'].includes(d.direction) || !Number.isSafeInteger(d.initial) || d.initial<0) fail('Неверный начальный долг.','initial');
    for (const g of state.goals) {
      if (!has('accounts',g.account)) fail('Выберите счёт цели.','account');
      if (!Number.isSafeInteger(g.target) || g.target<=0) fail('Укажите положительную сумму цели.','target');
      if (!Number.isSafeInteger(g.initial) || g.initial<0) fail('Неверная сумма начальных накоплений.','initial');
      if (g.deadline && !validDate(g.deadline)) fail('Укажите корректный срок.','deadline');
      if (g.startDate && (!validDate(g.startDate) || !Number.isSafeInteger(g.createdAt))) fail('Повреждена дата создания цели.');
    }
    // A conservative bound keeps every aggregation exact, including historical periods.
    const gross=[...state.accounts.map(a=>Math.abs(a.initial)),...state.debts.map(d=>d.initial),...state.goals.map(g=>g.initial)];
    for (const op of state.operations) {
      if (!Object.hasOwn(types,op.type) || !Number.isSafeInteger(op.cents) || op.cents<=0) fail('Укажите положительную сумму с точностью до сотых.','amount');
      if (!validDate(op.date)) fail('Укажите корректную дату.','date');
      if (!Number.isSafeInteger(op.createdAt) || typeof op.comment!=='string') fail('Повреждены данные операции.');
      if (!has('accounts',op.account)) fail('Выберите счёт.','account');
      if (transfers.includes(op.type) && (!has('accounts',op.to) || op.to===op.account)) fail('Выберите другой счёт получения.','to');
      if (['income','expense'].includes(op.type)) {
        const cat=(op.type==='income'?incomeCategories:categories).find(c=>c.name===op.category);
        if (!cat) fail('Выберите категорию.','category');
        if (!cat.items.includes(op.subcategory)) fail('Выберите подкатегорию.','subcategory');
        if (op.type==='expense' && !priorities.includes(op.priority)) fail('Выберите приоритет.','priority');
      }
      if (['borrow','repay','lend','collect'].includes(op.type)) {
        const debt=state.debts.find(d=>d.id===op.debt);
        if (!debt || debt.direction!==(['borrow','repay'].includes(op.type)?'owe':'owed')) fail('Выберите долг нужного направления.','debt');
      }
      if (['buy','sell'].includes(op.type) && !has('assets',op.asset)) fail('Выберите инвестицию.','asset');
      if (op.type==='sell' && (!Number.isSafeInteger(op.cost) || op.cost<=0)) fail('Укажите положительную себестоимость.','cost');
      if (op.goal) {
        const g=state.goals.find(g=>g.id===op.goal);
        if (!g || !['save','withdraw'].includes(op.type) || g.account!==(op.type==='save'?op.to:op.account)) fail('Накопительный счёт должен совпадать со счётом цели.','goal');
      }
      gross.push(op.cents,op.type==='sell'?op.cost:0);
    }
    sum(gross); snapshot(state);
    return state;
  };
  const commit = (storage,next) => { validate(next); storage.setItem(KEY,JSON.stringify(next)); return next; };
  const load = (storage) => {
    const current=storage.getItem(KEY);
    if (current!==null) return validate(JSON.parse(current));
    const state=empty(), legacy=storage.getItem('viktor-expenses-v1');
    if (legacy!==null) {
      const rows=JSON.parse(legacy);
      if (!Array.isArray(rows)) fail('Повреждено старое хранилище расходов.');
      state.operations=rows.map((r,i)=>({...r,id:`legacy-${i}`,type:'expense',account:'general',createdAt:rows.length-i}));
      commit(storage,state);
    }
    return validate(state);
  };
  const add = (state,op) => validate({...state,operations:[{...op,id:uid(),createdAt:timestamp(state)},...state.operations]});
  const goalProgress = (g, saved, today=date()) => {
    const remaining=Math.max(0,g.target-saved), status=remaining===0?'Достигнута':g.deadline && g.deadline<today?'Срок прошёл':'Коплю';
    let monthly=null;
    if (g.deadline && g.deadline>=today) {
      const months=(Number(g.deadline.slice(0,4))-Number(today.slice(0,4)))*12+Number(g.deadline.slice(5,7))-Number(today.slice(5,7))+1;
      monthly=Math.ceil(remaining/months);
    }
    return {saved,remaining,status,monthly,percent:saved/g.target*100};
  };
  const reportRange = (kind,year,part) => {
    if (!Number.isInteger(year) || year<1 || year>9998) fail('Укажите год от 1 до 9998.');
    const months=kind==='year'?12:kind==='quarter'?3:1;
    if (!['month','quarter','year'].includes(kind) || !Number.isInteger(part) || part<1 || part>(kind==='quarter'?4:kind==='month'?12:1)) fail('Выберите корректный отчётный период.');
    const month=kind==='year'?0:(part-1)*months;
    const start=new Date(2000,month,1,12); start.setFullYear(year);
    const end=new Date(start); end.setMonth(end.getMonth()+months); end.setDate(0);
    const prev=new Date(start); prev.setMonth(prev.getMonth()-months);
    return {from:date(start),to:date(end),previousFrom:date(prev),previousTo:shift(date(start),-1)};
  };
  const previousRange = (from,to) => {
    const days=Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000)+1;
    return {from:shift(from,-days),to:shift(from,-1)};
  };
  const dynamics = (ops,from,to,daily) => {
    const bins=new Map();
    let cursor=from;
    while (cursor<=to) {
      const key=daily?cursor:cursor.slice(0,7); bins.set(key,[]);
      if (daily ? cursor===to : cursor.slice(0,7)===to.slice(0,7)) break;
      if (daily) cursor=shift(cursor,1);
      else { const d=new Date(cursor.slice(0,7)+'-01T12:00:00'); d.setMonth(d.getMonth()+1); cursor=date(d); }
    }
    for (const op of ops) { const key=daily?op.date:op.date.slice(0,7); bins.get(key)?.push(op); }
    return [...bins].map(([key,rows])=>({key,...stats(rows)}));
  };
  return {KEY,categories,priorities,incomeCategories,types,transfers,incoming,outgoing,fail,int,sum,money,percent,date,validDate,shift,displayDate,amount,uid,timestamp,empty,suggested,budgetEntries,stats,inRange,flow,snapshot,validate,commit,load,add,goalProgress,reportRange,previousRange,dynamics};
};

const Budget = (() => {
  const priorities = ["Обязательные", "Необходимые", "Дополнительные", "Необязательные", "Развивающие"];
  const categories = [
    { name: "Жильё и коммунальные услуги", priority: 0, items: ["Аренда", "Ипотека", "Электричество", "Вода", "Отопление", "Газ", "Вывоз мусора", "Ремонт", "Обслуживание жилья"] },
    { name: "Продукты и питание", priority: 1, items: ["Продукты", "Супермаркеты", "Рынки", "Кафе", "Рестораны", "Доставка еды", "Питание на работе"] },
    { name: "Транспорт", priority: 1, items: ["Такси", "Автобусы", "Бензин", "Ежегодное ТО", "Штрафы", "Страховка", "Ремонт автомобиля", "Парковка", "Автомойка"] },
    { name: "Одежда и внешний вид", priority: 2, items: ["Одежда", "Обувь", "Аксессуары", "Парикмахерская"] },
    { name: "Здоровье и медицина", priority: 1, items: ["Лекарства", "Анализы", "Обследования", "Консультации врачей", "Стоматология"] },
    { name: "Спорт и физическое развитие", priority: 4, items: ["Тренажёрный зал", "Спортивное питание", "Инвентарь", "Тренер", "Бассейн"] },
    { name: "Связь и цифровые услуги", priority: 1, items: ["Интернет", "Мобильная связь", "ChatGPT", "Claude", "Cursor", "Онлайн-подписки", "Облачные сервисы"] },
    { name: "Развлечения и досуг", priority: 3, items: ["Развлекательные мероприятия", "Кино", "Концерты", "Игры", "Хобби"] },
    { name: "Путешествия и отдых", priority: 3, items: ["Авиабилеты", "Билеты на поезд", "Гостиницы", "Туры", "Экскурсии", "Отпуск", "Карманные траты"] },
    { name: "Кредиты и рассрочки", priority: 0, items: ["Кредиты", "Проценты", "Kaspi-магазин"] },
    { name: "Техника", priority: 2, items: ["Техника"] },
    { name: "Образование и развитие", priority: 4, items: ["Образование", "Онлайн-курсы", "Профессиональные навыки"] }
  ];

return createBudgetModel(categories, priorities);
})();

// Интерфейс не использует сеть и выводит пользовательский текст через textContent.
const startBudgetUI = function(B) {
  const $=id=>document.getElementById(id);
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  const text=(tag,value,cls='')=>el(tag,cls,value);
  const button=(label,action,cls='')=>{const n=el('button',cls,label);n.type='button';n.addEventListener('click',action);return n;};
  const options=(control,items,placeholder='Выберите')=>{const saved=control.value;control.replaceChildren(new Option(placeholder,''),...items.map(item=>new Option(item.name,item.id)));if(items.some(i=>i.id===saved))control.value=saved;};
  const names=items=>items.map(name=>({id:name,name}));
  let state=B.empty(),readable=true;
  const storageMessage=message=>{$('storage-error').textContent=message;$('storage-error').hidden=false;};
  try {state=B.load(localStorage);} catch(error) {readable=false;storageMessage('Не удалось прочитать или перенести бюджет. Добавление приостановлено, исходные данные сохранены. '+error.message+' Проверьте доступ к хранилищу и обновите страницу.');}
  const clone=()=>JSON.parse(JSON.stringify(state));
  const persist=next=>{
    if(!readable)B.fail('Добавление приостановлено из-за ошибки хранилища.');
    B.validate(next);
    try {B.commit(localStorage,next);} catch(error) {storageMessage('Не удалось сохранить данные. Запись не добавлена, поля оставлены в форме. Проверьте доступ и свободное место в хранилище.');throw error;}
    state=next;$('storage-error').hidden=true;
  };
  const field=(form,id,label,type='text',items=[])=>{
    const box=el('div','field'); const lab=el('label','',label);lab.htmlFor=id;
    const input=el(type==='select'?'select':type==='textarea'?'textarea':'input');input.id=id;input.name=id;
    if(!['select','textarea'].includes(type))input.type=type;
    if(type==='select')options(input,items);
    if(type==='textarea')input.rows=2;
    const error=el('span','error');error.id=id+'-error';input.setAttribute('aria-describedby',error.id);
    input.addEventListener('input',()=>{error.textContent='';input.removeAttribute('aria-invalid');});
    input.addEventListener('change',()=>{error.textContent='';input.removeAttribute('aria-invalid');});
    box.append(lab,input,error);form.append(box);return {box,input,error};
  };
  const forms=[];
  const buildForm=(host,prefix,definitions,onSubmit,label='Сохранить')=>{
    const form=el('form');form.noValidate=true;
    const grid=el('div','form-grid');form.append(grid);
    const controls={};
    for(const d of definitions){controls[d.key]=field(grid,prefix+'-'+d.key,d.label,d.type||'text',d.items||[]);if(d.money)controls[d.key].input.inputMode='decimal';if(d.required)controls[d.key].input.required=true;}
    const footer=el('div','form-footer'),submit=el('button','primary',label);submit.type='submit';
    const status=el('p','form-status');status.setAttribute('role','status');footer.append(submit,status);form.append(footer);
    $(host).append(form);
    const api={form,controls,value:key=>controls[key].input.value,show:(key,show)=>{controls[key].box.hidden=!show;controls[key].input.disabled=!show;},set:(key,value)=>{controls[key].input.value=value;},status};
    form.addEventListener('submit',event=>{
      event.preventDefault();status.textContent='';status.className='form-status';
      Object.values(controls).forEach(c=>{c.error.textContent='';c.input.removeAttribute('aria-invalid');});
      try {
        for(const [key,c] of Object.entries(controls))if(!c.input.disabled&&c.input.required&&!c.input.value.trim())B.fail('Заполните поле.',key);
        onSubmit(api);renderAll();status.textContent='Сохранено.';
      } catch(error) {
        const c=controls[error.field];
        if(c&&!c.input.disabled){c.error.textContent=error.message;c.input.setAttribute('aria-invalid','true');c.input.focus();}
        else {status.textContent=error.message||'Не удалось сохранить данные.';status.className='form-status error';}
      }
    });
    forms.push(api);return api;
  };
  const moneyValue=(f,key,zero=false,signed=false)=>{const value=B.amount(f.value(key),zero,signed);if(value===null)B.fail('Введите '+(zero?'неотрицательную':'положительную')+' сумму, не более двух знаков после запятой.',key);return value;};
  const displayTable=(headers,rows)=>{
    const wrap=el('div','table-wrap');wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',headers.join(', '));
    const table=el('table'),head=el('thead'),tr=el('tr');headers.forEach(h=>{const th=text('th',h);th.scope='col';tr.append(th);});head.append(tr);table.append(head);
    const body=el('tbody');rows.forEach(row=>{const line=el('tr');row.forEach(value=>line.append(text('td',String(value))));body.append(line);});table.append(body);wrap.append(table);return wrap;
  };
  const metric=(label,value)=>{const div=el('div','metric');div.append(text('span',label),text('strong',value));return div;};
  const metrics=stats=>{const n=el('div','metrics');n.append(metric('Доходы',B.money(stats.income)),metric('Расходы',B.money(stats.expense)),metric('Результат',B.money(stats.result)));return n;};
  const chooseView=id=>{
    document.querySelectorAll('.view').forEach(n=>n.hidden=n.id!=='view-'+id);
    document.querySelectorAll('[data-view]').forEach(n=>{if(n.dataset.view===id)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');});
    if(id==='analytics')renderAnalytics();if(id==='reports')renderReport();
  };
  document.querySelectorAll('[data-view]').forEach(n=>n.addEventListener('click',()=>chooseView(n.dataset.view)));
  const createRange=(host,defaultMonth=false)=>{
    const box=el('fieldset','period');box.append(text('legend','Период операций'));
    const grid=el('div','range-fields'),from=field(grid,host+'-from','С','date').input,to=field(grid,host+'-to','По','date').input;box.append(grid);
    const presets=el('div','presets'),error=el('p','error');error.setAttribute('role','alert');box.append(presets,error);$(host).append(box);
    const api={from,to,changed:()=>{},get:()=>{
      error.textContent='';
      if((from.value&&!B.validDate(from.value))||(to.value&&!B.validDate(to.value))||(from.value&&to.value&&from.value>to.value)){error.textContent='Укажите корректный период: начало не позже конца.';return null;}
      return {from:from.value,to:to.value};
    }};
    const setPeriod=(period)=>{
      const today=B.date();from.value=period==='all'?'':period==='month'?today.slice(0,7)+'-01':B.shift(today,1-Number(period));to.value=period==='all'?'':today;
      [...presets.children].forEach(n=>n.setAttribute('aria-pressed',String(n.dataset.period===period)));
    };
    [['1','Сутки'],['7','7 дней'],['14','14 дней'],['month','Месяц'],['all','Всё время']].forEach(([id,label])=>{const b=button(label,()=>{setPeriod(id);api.changed();});b.dataset.period=id;presets.append(b);});
    [from,to].forEach(n=>n.addEventListener('change',()=>{[...presets.children].forEach(b=>b.setAttribute('aria-pressed','false'));api.changed();}));
    setPeriod(defaultMonth?'month':'all');return api;
  };
  const makeEntryForm=(host,prefix,advanced)=>{
    const typeItems=Object.entries(B.types).filter(([id])=>advanced||['expense','income'].includes(id)).map(([id,name])=>({id,name}));
    const f=buildForm(host,prefix,[
      {key:'type',label:'Вид операции',type:'select',items:typeItems,required:true},
      {key:'amount',label:'Сумма',money:true,required:true},
      {key:'date',label:'Дата',type:'date',required:true},
      {key:'account',label:advanced?'Счёт / откуда':'Счёт',type:'select',required:true},
      {key:'to',label:'На счёт',type:'select',required:true},
      {key:'category',label:'Категория',type:'select',required:true},
      {key:'subcategory',label:'Подкатегория',type:'select',required:true},
      {key:'priority',label:'Приоритет · можно изменить',type:'select',items:names(B.priorities),required:true},
      {key:'debt',label:'Долг',type:'select',required:true},
      {key:'asset',label:'Инвестиция',type:'select',required:true},
      {key:'cost',label:'Себестоимость проданной части',money:true,required:true},
      {key:'goal',label:'Цель · необязательно',type:'select'},
      {key:'comment',label:'Комментарий · необязательно',type:'textarea'}
    ],f=>{
      const type=f.value('type'),op={type,cents:moneyValue(f,'amount'),date:f.value('date'),account:f.value('account'),comment:f.value('comment').trim()};
      if(B.transfers.includes(type))op.to=f.value('to');
      if(['income','expense'].includes(type)){op.category=f.value('category');op.subcategory=f.value('subcategory');if(type==='expense')op.priority=f.value('priority');}
      if(['borrow','repay','lend','collect'].includes(type))op.debt=f.value('debt');
      if(['buy','sell'].includes(type))op.asset=f.value('asset');
      if(type==='sell')op.cost=moneyValue(f,'cost');
      if(['save','withdraw'].includes(type)&&f.value('goal'))op.goal=f.value('goal');
      persist(B.add(state,op));f.set('amount','');f.set('comment','');f.set('cost','');f.set('date',B.date());
    },'Добавить операцию');
    const refreshSubcategory=()=>{
      const list=f.value('type')==='income'?B.incomeCategories:B.categories;
      const cat=list.find(c=>c.name===f.value('category'));
      options(f.controls.subcategory.input,names(cat?.items||[]),cat?'Выберите подкатегорию':'Сначала выберите категорию');
      f.set('subcategory','');f.controls.subcategory.input.disabled=!cat;f.set('priority','');
    };
    const update=()=>{
      const type=f.value('type'),entry=['expense','income'].includes(type);
      f.show('category',entry);f.show('subcategory',entry);f.show('priority',type==='expense');
      f.show('to',B.transfers.includes(type));f.show('debt',['borrow','repay','lend','collect'].includes(type));
      f.show('asset',['buy','sell'].includes(type));f.show('cost',type==='sell');f.show('goal',['save','withdraw'].includes(type));
      options(f.controls.category.input,names((type==='income'?B.incomeCategories:B.categories).map(c=>c.name)));f.set('category','');refreshSubcategory();f.refreshResources();
    };
    f.refreshResources=()=>{
      options(f.controls.account.input,state.accounts);options(f.controls.to.input,state.accounts);
      options(f.controls.debt.input,state.debts.filter(d=>d.direction===(['borrow','repay'].includes(f.value('type'))?'owe':'owed')));
      options(f.controls.asset.input,state.assets);options(f.controls.goal.input,state.goals,'Без привязки к цели');
      if(state.accounts.length===1)f.set('account',state.accounts[0].id);
    };
    f.controls.type.input.addEventListener('change',update);
    f.controls.category.input.addEventListener('change',refreshSubcategory);
    f.controls.subcategory.input.addEventListener('change',()=>{const cat=B.categories.find(c=>c.name===f.value('category'));if(f.value('type')==='expense')f.set('priority',cat&&f.value('subcategory')?B.suggested(cat,f.value('subcategory')):'');});
    const syncGoalAccount=()=>{const g=state.goals.find(g=>g.id===f.value('goal'));if(g)f.set(f.value('type')==='save'?'to':'account',g.account);};
    f.controls.goal.input.addEventListener('change',syncGoalAccount);
    f.set('type','expense');f.set('date',B.date());update();f.update=update;f.syncGoalAccount=syncGoalAccount;return f;
  };
  const entryForm=makeEntryForm('budget-form-host','entry',false),operationForm=makeEntryForm('operation-form-host','operation',true);
  const resourceForm=buildForm('resource-form-host','resource',[
    {key:'kind',label:'Что добавить',type:'select',items:[{id:'accounts',name:'Счёт'},{id:'debts',name:'Долг'},{id:'assets',name:'Инвестиция'}],required:true},
    {key:'name',label:'Название',required:true},
    {key:'initial',label:'Начальный остаток',money:true,required:true},
    {key:'direction',label:'Направление долга',type:'select',items:[{id:'owe',name:'Я должен'},{id:'owed',name:'Мне должны'}],required:true}
  ],f=>{
    const kind=f.value('kind'),next=clone(),record={id:B.uid(),name:f.value('name').trim()};
    if(kind!=='assets')record.initial=moneyValue(f,'initial',true,kind==='accounts');
    if(kind==='debts')record.direction=f.value('direction');next[kind].push(record);persist(next);f.set('name','');f.set('initial','0');
  },'Добавить');
  const resourceKind=()=>{const kind=resourceForm.value('kind');resourceForm.show('initial',kind!=='assets');resourceForm.show('direction',kind==='debts');};
  resourceForm.set('kind','accounts');resourceForm.set('initial','0');resourceKind();resourceForm.controls.kind.input.addEventListener('change',resourceKind);
  const goalForm=buildForm('goal-form-host','goal',[
    {key:'name',label:'Название цели',required:true}, {key:'target',label:'Целевая сумма',money:true,required:true},
    {key:'account',label:'Накопительный счёт',type:'select',required:true}, {key:'initial',label:'Уже отложено на счёте',money:true,required:true},
    {key:'deadline',label:'Срок · необязательно',type:'date'}
  ],f=>{const next=clone();next.goals.push({id:B.uid(),name:f.value('name').trim(),target:moneyValue(f,'target'),initial:moneyValue(f,'initial',true),account:f.value('account'),deadline:f.value('deadline'),startDate:B.date(),createdAt:B.timestamp(state)});persist(next);f.set('name','');f.set('target','');f.set('initial','0');f.set('deadline','');},'Создать цель');
  goalForm.set('initial','0');
  const budgetRange=createRange('budget-period'),journalRange=createRange('journal-period'),analyticsRange=createRange('analytics-period',true);
  const filterType=field($('journal-filters'),'filter-type','Вид операции','select',Object.entries(B.types).map(([id,name])=>({id,name}))).input;
  const filterAccount=field($('journal-filters'),'filter-account','Счёт','select').input;
  const filterCategory=field($('journal-filters'),'filter-category','Категория','select',names([...B.categories,...B.incomeCategories].map(c=>c.name))).input;
  options(filterType,Object.entries(B.types).map(([id,name])=>({id,name})),'Все виды');options(filterCategory,names([...B.categories,...B.incomeCategories].map(c=>c.name)),'Все категории');
  const renderHistory=(host,ops)=>{
    const target=$(host);target.replaceChildren();
    if(!ops.length){target.append(text('p','Операций за выбранный период нет.','empty-state'));return;}
    const list=el('ol','expense-list');
    for(const op of ops){
      const li=el('li','expense'),top=el('div','expense-top');top.append(text('span',op.subcategory||B.types[op.type],'expense-title'),text('strong',B.money(op.cents),'expense-amount'));
      const account=state.accounts.find(a=>a.id===op.account)?.name||'',to=state.accounts.find(a=>a.id===op.to)?.name;
      const description=[B.types[op.type],op.category,account+(to?' → '+to:''),state.debts.find(d=>d.id===op.debt)?.name,state.assets.find(a=>a.id===op.asset)?.name,state.goals.find(g=>g.id===op.goal)?.name].filter(Boolean).join(' · ');
      li.append(top,text('p',description,'expense-category'));
      const meta=el('div','expense-meta'),time=text('time',B.displayDate(op.date));time.dateTime=op.date;meta.append(time);if(op.priority)meta.append(text('span',op.priority,'badge'));li.append(meta);
      if(op.type==='sell')li.append(text('p',`Себестоимость: ${B.money(op.cost)} · Результат продажи: ${B.money(op.cents-op.cost)}`,'hint'));
      if(op.comment)li.append(text('p',op.comment,'expense-comment'));list.append(li);
    }
    target.append(text('p',`Записей: ${ops.length}`,'hint'),list);
  };
  const renderBudgetHistory=()=>{const range=budgetRange.get();if(!range){$('budget-history').replaceChildren();return;}const ops=B.budgetEntries(state.operations).filter(op=>B.inRange(op,range.from,range.to));renderHistory('budget-history',ops);$('budget-history').prepend(metrics(B.stats(ops)));};
  const renderJournal=()=>{
    const range=journalRange.get();if(!range){$('journal').replaceChildren();return;}
    const ops=state.operations.filter(op=>B.inRange(op,range.from,range.to)&&(!filterType.value||op.type===filterType.value)&&(!filterAccount.value||op.account===filterAccount.value||op.to===filterAccount.value)&&(!filterCategory.value||op.category===filterCategory.value||(op.type==='sell'&&op.cents>op.cost&&filterCategory.value==='Пассивный доход')));
    renderHistory('journal',ops);const flow=B.flow(ops,filterAccount.value),summary=el('div','metrics');summary.append(metric('Поступления',B.money(flow.in)),metric('Списания',B.money(flow.out)));$('journal').prepend(summary);
  };
  const renderResources=()=>{
    const balances=B.snapshot(state,B.date()),rows=[];
    state.accounts.forEach(a=>rows.push([a.name,'Счёт',B.money(balances.accounts[a.id])]));
    state.debts.forEach(a=>rows.push([a.name,a.direction==='owe'?'Я должен':'Мне должны',B.money(balances.debts[a.id])]));
    state.assets.forEach(a=>rows.push([a.name,'Вложено по себестоимости',B.money(balances.assets[a.id])]));
    $('resources').replaceChildren(displayTable(['Название','Вид','Остаток'],rows));
    entryForm.refreshResources();operationForm.refreshResources();options(goalForm.controls.account.input,state.accounts);options(filterAccount,state.accounts,'Все счета');
  };
  const goalCard=(g,saved,actions=true)=>{
    const p=B.goalProgress(g,saved),card=el('section','panel goal-card');card.append(text('h3',g.name),text('span',p.status,'badge'));
    card.append(text('p',`${B.money(saved)} из ${B.money(g.target)} · ${B.percent(p.percent)}`));
    const progress=el('progress');progress.max=100;progress.value=Math.min(100,p.percent);progress.setAttribute('aria-label','Прогресс цели «'+g.name+'»');card.append(progress,text('p','Осталось: '+B.money(p.remaining),'hint'));
    if(g.deadline)card.append(text('p','Срок: '+B.displayDate(g.deadline),'hint'));
    if(p.monthly!==null)card.append(text('p','Ориентир в месяц: '+B.money(p.monthly),'hint'));
    if(actions){const buttons=el('div','presets');['save','withdraw'].forEach(type=>buttons.append(button(type==='save'?'Пополнить':'Снять',()=>{operationForm.set('type',type);operationForm.update();operationForm.set('goal',g.id);operationForm.syncGoalAccount();chooseView('operations');$('operation-form-host').scrollIntoView({block:'start'});})));card.append(buttons);}
    return card;
  };
  const renderGoals=()=>{const balances=B.snapshot(state,B.date());$('goal-cards').replaceChildren(...state.goals.map(g=>goalCard(g,balances.goals[g.id])));if(!state.goals.length)$('goal-cards').append(text('p','Целей пока нет. Создайте первую цель выше.','empty-state'));};
  const appendSection=(root,title,headers,rows)=>{const block=el('section','panel');block.append(text('h3',title),displayTable(headers,rows));root.append(block);return block;};
  const change=(current,previous)=>`${B.money(current-previous)} · ${previous?B.percent((current-previous)/previous*100):'Нет базы для сравнения'}`;
  const renderAnalysis=(root,range,previous,title,daily)=>{
    root.replaceChildren();
    const ops=state.operations.filter(op=>B.inRange(op,range.from,range.to)),s=B.stats(ops),p=B.stats(state.operations.filter(op=>B.inRange(op,previous.from,previous.to)));
    const heading=el('section','panel');heading.append(text('h2',title),text('p',`${B.displayDate(range.from)} — ${B.displayDate(range.to)}`,'hint'),metrics(s));
    if(!ops.length)heading.append(text('p','За этот период операций нет.','hint'));
    if(range.to>B.date())heading.append(text('p','Период ещё не завершён.','hint'));
    root.append(heading);
    appendSection(root,'Результаты',['Показатель','Значение'],[
      ['Доля остатка',s.rate===null?'Нет доходов':B.percent(s.rate)],['Прибыль от продаж инвестиций',B.money(s.profit)],['Убытки от продаж инвестиций',B.money(s.loss)],['Результат с учётом убытков',B.money(s.adjusted)]
    ]);
    appendSection(root,`Сравнение с ${B.displayDate(previous.from)} — ${B.displayDate(previous.to)}`,['Показатель','Предыдущий период','Изменение'],[['Доходы',B.money(p.income),change(s.income,p.income)],['Расходы',B.money(p.expense),change(s.expense,p.expense)]]);
    const entries=B.budgetEntries(ops);
    for(const kind of ['income','expense']){
      const total=kind==='income'?s.income:s.expense,rows=[];
      for(const cat of kind==='income'?B.incomeCategories:B.categories){
        const catEntries=entries.filter(op=>op.type===kind&&op.category===cat.name),catSum=B.sum(catEntries.map(op=>op.cents));
        rows.push([cat.name,B.money(catSum),total?B.percent(catSum/total*100):'0%']);
        for(const sub of cat.items){const value=B.sum(catEntries.filter(op=>op.subcategory===sub).map(op=>op.cents));rows.push(['· '+sub,B.money(value),total?B.percent(value/total*100):'0%']);}
      }
      appendSection(root,kind==='income'?'Структура доходов':'Структура расходов',['Категория / подкатегория','Сумма','Доля'],rows);
    }
    appendSection(root,'Приоритеты расходов',['Приоритет','Сумма','Доля'],B.priorities.map(priority=>{const value=B.sum(entries.filter(op=>op.type==='expense'&&op.priority===priority).map(op=>op.cents));return [priority,B.money(value),s.expense?B.percent(value/s.expense*100):'0%'];}));
    appendSection(root,'Динамика',['Период','Доходы','Расходы','Результат'],B.dynamics(ops,range.from,range.to,daily).map(row=>[daily?B.displayDate(row.key):row.key.split('-').reverse().join('.'),B.money(row.income),B.money(row.expense),B.money(row.result)]));
    const before=B.snapshot(state,range.from,true),after=B.snapshot(state,range.to);
    const accountRows=state.accounts.map(a=>[a.name,B.money(before.accounts[a.id]),B.money(after.accounts[a.id])]);accountRows.push(['Всего денег',B.money(B.sum(Object.values(before.accounts))),B.money(B.sum(Object.values(after.accounts)))]);
    appendSection(root,'Денежные остатки',['Счёт','На начало','На конец'],accountRows);
    const holdings=[];
    for(const direction of ['owe','owed']){const items=state.debts.filter(d=>d.direction===direction);holdings.push([direction==='owe'?'Я должен':'Мне должны',B.money(B.sum(items.map(d=>before.debts[d.id]))),B.money(B.sum(items.map(d=>after.debts[d.id])))]);}
    holdings.push(['Инвестиции по себестоимости',B.money(B.sum(Object.values(before.assets))),B.money(B.sum(Object.values(after.assets)))]);
    appendSection(root,'Долги и вложения',['Показатель','На начало','На конец'],holdings);
    const movement=Object.entries(B.types).map(([type,label])=>{const rows=ops.filter(op=>op.type===type),flow=B.flow(rows);return [label,B.money(flow.in),B.money(flow.out)];});const overall=B.flow(ops);movement.push(['Всего без внутренних переводов',B.money(overall.in),B.money(overall.out)]);
    appendSection(root,'Движение денег',['Вид операции','Поступления','Списания'],movement);
  };
  const renderAnalytics=()=>{
    const input=analyticsRange.get();if(!input){$('analytics-output').replaceChildren();return;}
    const dates=state.operations.map(o=>o.date).sort();
    const from=input.from||[dates[0]||B.date(),input.to||B.date()].sort()[0];
    const to=input.to||[dates.at(-1)||B.date(),input.from||B.date()].sort().at(-1);
    if(from>to){$('analytics-output').replaceChildren(text('p','В выбранном периоде нет операций. Укажите обе границы периода.','hint'));return;}
    renderAnalysis($('analytics-output'),{from,to},B.previousRange(from,to),'Аналитика за период',from.slice(0,7)===to.slice(0,7));
    const goals=el('section','panel');goals.append(text('h3','Цели · На сегодня'));const snapshot=B.snapshot(state,B.date());
    if(!state.goals.length)goals.append(text('p','Целей пока нет.','hint'));else goals.append(displayTable(['Цель','Накоплено','Целевая сумма','Прогресс'],state.goals.map(g=>[g.name,B.money(snapshot.goals[g.id]),B.money(g.target),B.percent(snapshot.goals[g.id]/g.target*100)])));
    $('analytics-output').append(goals);
  };
  const reportKind=field($('report-controls'),'report-kind','Вид отчёта','select',[{id:'month',name:'Месяц'},{id:'quarter',name:'Квартал'},{id:'year',name:'Год'}]).input;
  const reportYear=field($('report-controls'),'report-year','Год','number').input;reportYear.min='1';reportYear.max='9998';reportYear.step='1';
  const reportPartField=field($('report-controls'),'report-part','Месяц / квартал','select'),reportPart=reportPartField.input;
  const updateReportPart=()=>{
    const today=new Date();let items=[];
    if(reportKind.value==='month')items=Array.from({length:12},(_,i)=>({id:String(i+1),name:new Date(2000,i,1).toLocaleDateString('ru-RU',{month:'long'})}));
    if(reportKind.value==='quarter')items=Array.from({length:4},(_,i)=>({id:String(i+1),name:['I','II','III','IV'][i]+' квартал'}));
    reportPartField.box.hidden=reportKind.value==='year';options(reportPart,items);reportPart.value=String(reportKind.value==='month'?today.getMonth()+1:Math.floor(today.getMonth()/3)+1);
  };
  const renderReport=()=>{
    $('report-error').textContent='';
    try{const range=B.reportRange(reportKind.value,Number(reportYear.value),reportKind.value==='year'?1:Number(reportPart.value));const title=reportKind.value==='year'?`Отчёт за ${reportYear.value} год`:`Отчёт · ${reportPart.selectedOptions[0]?.textContent||''} ${reportYear.value}`;
      renderAnalysis($('report-output'),range,{from:range.previousFrom,to:range.previousTo},title,reportKind.value==='month');
      if(range.to>B.date())$('report-output').firstChild.append(text('p','Сравнение с полным предыдущим календарным периодом.','hint'));
    }catch(error){$('report-output').replaceChildren();$('report-error').textContent=error.message;}
  };
  reportKind.value='month';reportYear.value=String(new Date().getFullYear());updateReportPart();
  reportKind.addEventListener('change',()=>{updateReportPart();renderReport();});[reportPart,reportYear].forEach(n=>n.addEventListener('change',renderReport));
  $('print-report').addEventListener('click',()=>{renderReport();if(!$('report-error').textContent)window.print();});
  budgetRange.changed=renderBudgetHistory;journalRange.changed=renderJournal;analyticsRange.changed=renderAnalytics;[filterType,filterAccount,filterCategory].forEach(n=>n.addEventListener('change',renderJournal));
  const renderAll=()=>{
    const today=B.date();$('month-label').textContent=new Date().toLocaleDateString('ru-RU',{month:'long',year:'numeric'});$('month-summary').replaceChildren(...metrics(B.stats(state.operations.filter(o=>o.date.slice(0,7)===today.slice(0,7)))).children);
    renderResources();renderGoals();renderBudgetHistory();renderJournal();renderAnalytics();renderReport();
  };
  renderAll();let renderedDate=B.date();
  const checkDate=()=>{if(renderedDate!==B.date()){renderedDate=B.date();renderAll();}};
  window.addEventListener('focus',checkDate);window.addEventListener('pageshow',checkDate);setInterval(checkDate,60000);
};

if (typeof document !== "undefined") startBudgetUI(Budget);
