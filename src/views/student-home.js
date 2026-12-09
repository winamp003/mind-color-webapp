import {dateKey} from '../data.js';
import {escapeHtml as esc,icon} from '../ui.js';

const activities=[
  {id:'color',glyph:'palette',title:'색으로 표현하기',description:'지금 내 마음과 가까운 색을 선택해요.'},
  {id:'emotion',glyph:'heart',title:'감정 선택하기',description:'지금 느끼는 감정을 골라요.'},
  {id:'photo',glyph:'camera',title:'사진으로 표현하기',description:'오늘의 마음을 사진으로 담아 봐요.'},
  {id:'write',glyph:'pen',title:'글로 표현하기',description:'오늘의 생각을 자유롭게 기록해요.'},
  {id:'chat',glyph:'chat',title:'AI와 대화하기',description:'누군가에게 이야기하고 싶을 때 이용해요.'},
];
const hasText=value=>typeof value==='string'&&value.trim().length>0;
const hasColor=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
const hasExpression=(record,activity)=>activity==='color'?hasColor(record.color):activity==='emotion'?Array.isArray(record.emotions)&&record.emotions.some(hasText):activity==='write'?hasText(record.title)||hasText(record.body):activity==='photo'?hasText(record.photo):false;

export function renderStudentHome({records=[],studentId,day=dateKey(),chatCompleted=false}={}) {
  const today=typeof studentId==='string'&&studentId&&Array.isArray(records)?records.filter(record=>record&&record.studentId===studentId&&record.date===day&&hasText(record.id)):[];
  const cards=activities.map(activity=>{
    const saved=today.find(record=>hasExpression(record,activity.id)&&record.persisted!==false&&(activity.id==='photo'||record.temporary!==true));
    const temporary=Boolean(saved&&activity.id==='photo'||activity.id==='chat'&&chatCompleted);
    const complete=Boolean(saved||activity.id==='chat'&&chatCompleted);
    const href=saved?`#/student/${activity.id}/${encodeURIComponent(saved.id)}`:`#/student/${activity.id}`;
    let status='시작하기 →';
    if(temporary)status=activity.id==='chat'?'대화 마침 · 이 탭에서만':'이 탭에 임시 보관';
    else if(complete&&activity.id==='color')status=`<span class="activity-swatch" style="background:${saved.color}" aria-hidden="true"></span>${esc(hasText(saved.colorName)?saved.colorName:'선택한 색')} · 기록 완료`;
    else if(complete&&activity.id==='emotion')status=`${esc(saved.emotions.filter(hasText).join(' · '))} · 기록 완료`;
    else if(complete)status='기록 완료';
    return `<a class="activity-card${complete?' is-complete':''}${temporary?' is-temporary':''}${activity.id==='chat'?' activity-card--chat':''}" data-activity="${activity.id}" href="${href}"><div class="activity-card-top"><span class="activity-icon">${icon(activity.glyph)}</span>${complete?`<span class="activity-check" aria-hidden="true">${icon('check')}</span>`:''}</div><h2>${activity.title}</h2><p>${activity.description}</p><span class="activity-status">${status}</span></a>`;
  }).join('');
  return `<section class="activity-home" aria-labelledby="activity-home-title"><div class="activity-heading"><h1 id="activity-home-title">오늘은 어떤 방식으로 마음을 표현하고 싶나요?</h1><p>하고 싶은 활동만 선택해도 괜찮아요.</p></div><div class="activity-grid">${cards}</div></section>`;
}
