// electron-packager does not always stamp the icon on Windows, so set it again with rcedit.
const { rcedit } = require('rcedit');
const path = require('path');
(async () => {
  const exe = path.join(__dirname, '..', 'dist', 'Meowluncher-win32-x64', 'Meowluncher.exe');
  const icon = path.join(__dirname, '..', 'src', 'assets', 'icon.ico');
  try {
    await rcedit(exe, {
      icon,
      'version-string': {
        FileDescription: 'Meowluncher',
        ProductName: 'Meowluncher',
        CompanyName: 'Meow',
        LegalCopyright: 'Meow',
        OriginalFilename: 'Meowluncher.exe',
      },
    });
    console.log('ICON SET OK ->', exe);
  } catch (e) {
    console.error('ICON SET FAILED', e);
    process.exit(1);
  }
})();
