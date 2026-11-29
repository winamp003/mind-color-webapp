import {createHash} from 'node:crypto';
import {FieldValue} from 'firebase-admin/firestore';
import {getFirebaseAdminServices} from './firebase-admin.mjs';
const approvalRef=uid=>getFirebaseAdminServices().db.collection('roleApprovals').doc(createHash('sha256').update(uid).digest('hex'));
export function firebaseApprovalDependencies(){
 return {
  verifyToken:token=>getFirebaseAdminServices().auth.verifyIdToken(token,true),
  getUser:uid=>getFirebaseAdminServices().auth.getUser(uid),
  listUsers:(size,cursor)=>getFirebaseAdminServices().auth.listUsers(size,cursor),
  readApproval:async uid=>{const snapshot=await approvalRef(uid).get();return snapshot.exists?snapshot.data():null;},
  reserveApproval:(uid,data)=>approvalRef(uid).create({...data,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()}),
  updateApproval:(uid,data)=>approvalRef(uid).update({...data,updatedAt:FieldValue.serverTimestamp()}),
  setClaims:(uid,claims)=>getFirebaseAdminServices().auth.setCustomUserClaims(uid,claims),
  now:Date.now,
 };
}
