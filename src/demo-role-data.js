import {dateKey} from './data.js';

// Separate, tab-only fixtures. These are shared/submitted copies, never private originals.
export function createRoleDemoData(){
 const today=dateKey();
 const classes=[{id:'demo-class-1',name:'가상 2학년 1반',year:2026,grade:2,section:'1',status:'active',version:1,studentCount:2,teacherCount:1},{id:'demo-class-2',name:'가상 2학년 2반',year:2026,grade:2,section:'2',status:'active',version:1,studentCount:0,teacherCount:1}];
 const users=[
  {uid:'demo-admin',displayName:'가상 관리자',email:'admin@example.test',role:'admin',disabled:false,classes:[]},
  {uid:'demo-teacher',displayName:'가상 교사',email:'teacher@example.test',role:'teacher',disabled:false,classes:classes.map(({id,name})=>({id,name}))},
  {uid:'demo-student-a',displayName:'가상 학생 가',email:'student-a@example.test',role:'student',disabled:false,classes:[{id:classes[0].id,name:classes[0].name}]},
  {uid:'demo-student-b',displayName:'가상 학생 나',email:'student-b@example.test',role:'student',disabled:false,classes:[{id:classes[0].id,name:classes[0].name}]},
  {uid:'demo-student-c',displayName:'가상 학생 다',email:'student-c@example.test',role:'student',disabled:false,classes:[]},
  {uid:'demo-pending',displayName:'가상 가입 대기',email:'pending@example.test',role:'pending',disabled:false,classes:[],approvalEligible:true},
  {uid:'demo-inactive',displayName:'가상 비활성 교사',email:'inactive@example.test',role:'teacher',disabled:true,classes:[]},
 ];
 const students=users.filter(u=>u.classes.some(c=>c.id===classes[0].id)&&u.role==='student').map((u,i)=>({id:u.uid,name:u.displayName,number:i+1}));
 const sharedCopies=[
  {id:'demo-shared-a',studentId:'demo-student-a',title:'함께 나눈 가상 기록',body:'가상 학생이 공유에 동의한 연습용 글입니다.',color:'#A8BFCF',colorName:'내가 고른 파랑',emotions:['편안해요'],date:today,shared:true,submitted:false,feedback:'',feedbackEditable:true,photo:''},
  {id:'demo-submitted-b',studentId:'demo-student-b',title:'제출한 가상 표현',body:'수행평가로 제출한 사본을 확인하는 예시입니다.',color:'#D7BF86',colorName:'내가 고른 노랑',emotions:['뿌듯해요'],date:today,shared:false,submitted:true,feedback:'어떤 장면을 표현했는지 자신의 말로 남겨 주었네요.',feedbackEditable:true,photo:''},
  {id:'demo-safety-a',studentId:'demo-student-a',title:'지금 안전을 확인해 주세요 · 가상 예시',body:'실제 사건이 아닌 가상 시나리오입니다. 혼자 있기 어렵고 지금 안전을 지킬 수 있도록 선생님이 직접 확인해 주셨으면 해요.',color:'',colorName:'',emotions:[],date:today,shared:true,submitted:false,studentRequestedHelp:true,demoSupportScenario:'safety-request',feedback:'',feedbackEditable:true,photo:''},
  {id:'demo-bullying-b',studentId:'demo-student-b',title:'반복되는 관계 어려움 · 가상 예시',body:'실제 사건이 아닌 가상 시나리오입니다. 반복되는 따돌림 상황을 선생님과 따로 이야기하고 도움을 받고 싶어요.',color:'',colorName:'',emotions:['속상해요'],date:today,shared:true,submitted:false,studentRequestedHelp:true,demoSupportScenario:'repeated-bullying',feedback:'',feedbackEditable:true,photo:''},
  {id:'demo-help-a',studentId:'demo-student-a',title:'이야기할 시간을 부탁해요 · 가상 예시',body:'실제 사건이 아닌 가상 시나리오입니다. 수업을 따라가는 방법을 선생님과 함께 의논하고 싶어요.',color:'',colorName:'',emotions:['잘 모르겠어요'],date:today,shared:true,submitted:false,studentRequestedHelp:true,demoSupportScenario:'explicit-help',feedback:'',feedbackEditable:true,photo:''},
  {id:'demo-week-a',studentId:'demo-student-a',title:'지난주 나눈 경험 · 가상 예시',body:'지난주에 공유를 선택했던 가상 기록입니다.',color:'#B5C5A2',colorName:'내가 고른 초록',emotions:['편안해요'],date:dateKey(-8),shared:true,submitted:false,feedback:'가상 교사가 확인한 예시 피드백입니다.',feedbackEditable:true,photo:''},
  {id:'demo-month-b',studentId:'demo-student-b',title:'지난달 돌아보기 · 가상 예시',body:'지난달에 공유를 선택했던 가상 기록입니다.',color:'#D9B2AE',colorName:'내가 고른 분홍',emotions:['복잡해요'],date:dateKey(-35),shared:true,submitted:false,feedback:'',feedbackEditable:true,photo:''},
 ];
 for(const record of sharedCopies){record.classId=classes[0].id;record.sourceId=record.id;record.active=true;record.demo=true;}
 return {classes,users,students,sharedCopies,assignment:{id:'demo-assignment',title:'나의 경험을 표현하고 돌아보기',description:'색과 글에 담은 나의 의미를 스스로 설명하는 가상 과제입니다.',dueDate:today}};
}
