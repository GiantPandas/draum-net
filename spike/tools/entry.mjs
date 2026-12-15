// esbuild entry: re-export peerjs as a clean ESM default so the game can import it by relative path.
import Peer from 'peerjs';
export default Peer;