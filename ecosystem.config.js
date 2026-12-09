/* eslint-disable prefer-exponentiation-operator */
/* eslint-disable camelcase */ // pm2's option names
module.exports = [
  {
    name: 'brainbox',
    script: 'bin/www',
    expBackoffRestartDelay: 100,
    // Restart before the server's memory (3.5 GiB) fills and it stops
    // answering. pm2 checks the resident memory every 30 s, not what is in swap
    // (2200M since 9 December 2026: the 7T brain of the T1_19pcw_7T project
    // alone takes 800 MB to 1.1 GB, and 1500M put the server in a restart loop)
    max_memory_restart: '2200M',
    // on SIGINT the app saves the loaded atlases, then exits: wait for that
    // before killing it (pm2's default is 1.6 s)
    kill_timeout: 60000,
    logDateFormat: 'YYYY-MM-DD HH:mm:ss.SSS',
    env: {
      'NODE_ENV': 'production'
    }
  }
];
