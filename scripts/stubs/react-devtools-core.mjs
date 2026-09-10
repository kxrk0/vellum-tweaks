// react-devtools-core stub — `ink` imports it unconditionally from its
// devtools module, but it is an optional peer that nobody installs. Aliased
// in scripts/build-cli.mjs so the bundle resolves without dragging a devtools
// client into the published CLI.
const noop = () => {};
export default {
  initialize: noop,
  connectToDevTools: noop,
  connectWithCustomMessagingProtocol: noop,
};
export { noop as initialize, noop as connectToDevTools };
