import { Node3D, print } from 'draum';

/** Logs one line each way in ready(). */
export class Logs extends Node3D {
  ready() {
    console.log('log in ready');
    console.warn('warn in ready');
    console.info('info in ready');
    console.error('error in ready');
    print('print in ready');
  }
}
