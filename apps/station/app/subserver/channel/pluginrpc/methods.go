// Package pluginrpc owns Channel's method names. Framing, lifecycle and
// bidirectional transport belong to the public SDK's pluginrpc package.
package pluginrpc

const (
	MethodBindingStart          = "bindingStart"
	MethodBindingStop           = "bindingStop"
	MethodDeliver               = "deliver"
	MethodResourceFetch         = "resourceFetch"
	MethodResourceUpload        = "resourceUpload"
	MethodAutomationSync        = "automationSync"
	MethodResolveAuthentication = "resolveAuthentication"
	MethodValidateApplication   = "validateApplication"
	MethodSetupConnectionOpen   = "setupConnectionOpen"
	MethodSetupConnectionClose  = "setupConnectionClose"
	MethodTestEmitEvent         = "test.emitEvent"
	MethodInboundEvent          = "inboundEvent"
	MethodConnectionStatus      = "connectionStatus"
	MethodGetCredential         = "getCredential"
	MethodCardAction            = "cardAction"
)
