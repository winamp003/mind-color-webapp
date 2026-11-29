export async function readPhoto(file){
 if(!['image/jpeg','image/png','image/webp'].includes(file?.type))throw Error('JPG, PNG, WebP 형식의 사진을 골라 주세요.');
 if(file.size>8*1024*1024)throw Error('8MB 이하의 사진을 골라 주세요.');
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();image.src=url;await image.decode();
  const ratio=Math.min(1,1100/Math.max(image.width,image.height));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));
  const context=canvas.getContext('2d');if(!context)throw Error();
  context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
  const photo=canvas.toDataURL('image/jpeg',0.8);if(photo.length>1800000)throw Error();
  return {photo,photoName:file.name};
 }catch{throw Error('사진을 준비하지 못했어요. 더 작은 사진이나 다른 파일을 골라 주세요.');}
 finally{URL.revokeObjectURL(url);}
}
