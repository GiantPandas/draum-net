import { node, Node3D, Camera3D } from 'draum';
import { Order } from '../scripts/order.js';

export default node(Node3D, { name: 'World' }, [node(Camera3D, { name: 'Cam', position: [0, 2, 6] }), node(Order, { name: 'Order' })]);
