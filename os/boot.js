import * as library from './os.js';

window.PseudoOS = library;
window.pseudoOS = library.startDemo(document.getElementById('root'), /*LOCAL_BANK*/{});
