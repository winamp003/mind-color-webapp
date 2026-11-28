import {dateKey} from './data.js';
export const canTeacherRead=record=>Boolean(record&&(record.shared||record.submitted));
export function newDraft(){return {id:'',date:dateKey(),title:'',body:'',color:'',colorName:'',emotions:[],photo:'',photoName:'',shared:false,submitted:false};}
export function validateDraft(draft){
if(!draft||!/^#[0-9a-f]{6}$/i.test(draft.color||''))return '나를 표현할 색을 하나 골라 주세요.';
if(!Array.isArray(draft.emotions)||!draft.emotions.length||draft.emotions.length>7||draft.emotions.some(v=>typeof v!=='string'||!v.trim()||v.length>30))return '감정을 선택하거나 30자 이내로 직접 적어 주세요.';
if(typeof draft.title!=='string'||!draft.title.trim()||draft.title.length>80)return '기록의 제목을 80자 이내로 적어 주세요.';
if(typeof draft.body!=='string'||!draft.body.trim()||draft.body.length>2000)return '오늘의 이야기를 2,000자 이내로 적어 주세요.';
if(typeof draft.colorName!=='string'||!draft.colorName.trim()||draft.colorName.length>30)return '색 이름은 30자 이내로 적어 주세요.';
if(!/^\d{4}-\d{2}-\d{2}$/.test(draft.date||''))return '기록 날짜를 확인해 주세요.';return '';}