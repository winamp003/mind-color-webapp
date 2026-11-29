// Demo is a separate development entry. No Firebase module is imported here.
const demoRequested=new URL(location.href).searchParams.get('demo')==='student';
if(import.meta.env.DEV&&demoRequested)await import('./demo-main.js');
else await import('./main.js');
