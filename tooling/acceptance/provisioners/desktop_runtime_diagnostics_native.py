from .home_station import HomeStationProvisioner


class DesktopRuntimeDiagnosticsNativeProvisioner(HomeStationProvisioner):
    """One unauthed Desktop; retain source/Station binding without actor reset."""

    environment_id = "desktop-runtime-diagnostics-native"
