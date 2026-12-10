// Demo is a separate development entry. No Firebase module is imported here.
const demoRequested = new URL(location.href).searchParams.get('demo');
if (import.meta.env.DEV && ['student', 'teacher', 'admin'].includes(demoRequested))
  await import('./demo-main.js');
else if (import.meta.env.DEV && demoRequested === 'login') await import('./login-preview.js');
else await import('./main.js');
