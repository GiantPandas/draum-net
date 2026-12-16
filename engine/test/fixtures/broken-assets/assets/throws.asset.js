export const asset = { format: 1, type: 'prop', name: 'Throws' };

export default function build() {
  throw new Error('no wood left');
}
