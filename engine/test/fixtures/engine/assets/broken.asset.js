export const asset = { format: 1, type: 'prop', name: 'Broken' };
export default function build() {
  throw new Error('this asset is broken on purpose');
}
