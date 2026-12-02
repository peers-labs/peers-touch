from __future__ import annotations

from collections.abc import Mapping

from tooling.acceptance.core import (
    EnvironmentContract,
    EnvironmentProvisioner,
    ProvisioningError,
    RuntimeCellLifecycle,
)

from .chat_storage_native import ChatStorageNativeProvisioner
from .x_config_home import XConfigHomeProvisioner
from .desktop_primary_navigation_native import (
    DesktopPrimaryNavigationNativeProvisioner,
)
from .desktop_shell_native import DesktopShellNativeProvisioner
from .desktop_runtime_diagnostics_native import DesktopRuntimeDiagnosticsNativeProvisioner
from .home_station import HomeStationProvisioner
from .mobile_native import (
    MobileAndroidPhysicalProvisioner,
    MobileNativeProvisioner,
)
from .mobile_search import MobileSearchSimulatorProvisioner
from .mobile_simulator import (
    ChatMixedNativeProvisioner,
    MobileDirectSimulatorProvisioner,
    MobileIOSLayoutSimulatorProvisioner,
    MobileRelaySimulatorProvisioner,
    MobileSimulatorProvisioner,
    MobileSocialIOSSimulatorProvisioner,
    MobileSocialSimulatorProvisioner,
    MobileStationLifecycleSimulatorProvisioner,
    SocialCrossStationMobileDesktopProvisioner,
    StationAccessNativeProvisioner,
)
from .native_desktop_linux import NativeDesktopLinuxProvisioner
from .native_desktop_macos import NativeDesktopMacOSProvisioner
from .native_desktop_windows import NativeDesktopWindowsProvisioner
from .native_tauri_embedded_webdriver import (
    CrossStationSocialNativeProvisioner,
    NativeTauriEmbeddedWebDriverProvisioner,
    NativeTauriSingleStationWebDriverProvisioner,
)
from .native_tauri_current_profile import (
    NativeTauriCurrentProfileProvisioner,
)
from .node_connectivity_agent_fencing import (
    NodeConnectivityAgentFencingProvisioner,
)
from .node_connectivity_cluster import (
    NodeConnectivityClusterProvisioner,
)
from .node_connectivity_durable_events import (
    NodeConnectivityDurableEventsProvisioner,
)
from .node_connectivity_oss_fencing import (
    NodeConnectivityOSSFencingProvisioner,
)
from .node_connectivity_shared_access import (
    NodeConnectivitySharedAccessProvisioner,
)
from .oauth2_client_local import (
    OAuth2ClientLocalBrowserProvisioner,
    OAuth2ClientLocalServiceProvisioner,
)
from .station_access_desktop_oauth_native import (
    StationAccessDesktopOAuthNativeProvisioner,
)
from .station_access_dual_relay import (
    StationAccessDualRelayProvisioner,
)
from .station_access_relay_role import StationAccessRelayRoleProvisioner


_PROVISIONERS: dict[str, type[EnvironmentProvisioner]] = {
    DesktopRuntimeDiagnosticsNativeProvisioner.environment_id: DesktopRuntimeDiagnosticsNativeProvisioner,
    XConfigHomeProvisioner.environment_id: XConfigHomeProvisioner,
    ChatMixedNativeProvisioner.environment_id: ChatMixedNativeProvisioner,
    ChatStorageNativeProvisioner.environment_id: ChatStorageNativeProvisioner,
    CrossStationSocialNativeProvisioner.environment_id: (
        CrossStationSocialNativeProvisioner
    ),
    DesktopPrimaryNavigationNativeProvisioner.environment_id: (
        DesktopPrimaryNavigationNativeProvisioner
    ),
    DesktopShellNativeProvisioner.environment_id: (
        DesktopShellNativeProvisioner
    ),
    HomeStationProvisioner.environment_id: HomeStationProvisioner,
    MobileNativeProvisioner.environment_id: MobileNativeProvisioner,
    MobileAndroidPhysicalProvisioner.environment_id: (
        MobileAndroidPhysicalProvisioner
    ),
    MobileDirectSimulatorProvisioner.environment_id: (
        MobileDirectSimulatorProvisioner
    ),
    MobileSearchSimulatorProvisioner.environment_id: MobileSearchSimulatorProvisioner,
    MobileIOSLayoutSimulatorProvisioner.environment_id: (
        MobileIOSLayoutSimulatorProvisioner
    ),
    MobileRelaySimulatorProvisioner.environment_id: (
        MobileRelaySimulatorProvisioner
    ),
    MobileSimulatorProvisioner.environment_id: MobileSimulatorProvisioner,
    MobileSocialIOSSimulatorProvisioner.environment_id: (
        MobileSocialIOSSimulatorProvisioner
    ),
    MobileSocialSimulatorProvisioner.environment_id: (
        MobileSocialSimulatorProvisioner
    ),
    MobileStationLifecycleSimulatorProvisioner.environment_id: (
        MobileStationLifecycleSimulatorProvisioner
    ),
    SocialCrossStationMobileDesktopProvisioner.environment_id: (
        SocialCrossStationMobileDesktopProvisioner
    ),
    StationAccessNativeProvisioner.environment_id: (
        StationAccessNativeProvisioner
    ),
    StationAccessDesktopOAuthNativeProvisioner.environment_id: (
        StationAccessDesktopOAuthNativeProvisioner
    ),
    StationAccessDualRelayProvisioner.environment_id: (
        StationAccessDualRelayProvisioner
    ),
    StationAccessRelayRoleProvisioner.environment_id: (
        StationAccessRelayRoleProvisioner
    ),
    NativeTauriEmbeddedWebDriverProvisioner.environment_id: NativeTauriEmbeddedWebDriverProvisioner,
    NativeTauriSingleStationWebDriverProvisioner.environment_id: (
        NativeTauriSingleStationWebDriverProvisioner
    ),
    NativeTauriCurrentProfileProvisioner.environment_id: NativeTauriCurrentProfileProvisioner,
    NodeConnectivityAgentFencingProvisioner.environment_id: (
        NodeConnectivityAgentFencingProvisioner
    ),
    NodeConnectivityClusterProvisioner.environment_id: (
        NodeConnectivityClusterProvisioner
    ),
    NodeConnectivityDurableEventsProvisioner.environment_id: (
        NodeConnectivityDurableEventsProvisioner
    ),
    NodeConnectivityOSSFencingProvisioner.environment_id: (
        NodeConnectivityOSSFencingProvisioner
    ),
    NodeConnectivitySharedAccessProvisioner.environment_id: (
        NodeConnectivitySharedAccessProvisioner
    ),
    OAuth2ClientLocalBrowserProvisioner.environment_id: (
        OAuth2ClientLocalBrowserProvisioner
    ),
    OAuth2ClientLocalServiceProvisioner.environment_id: (
        OAuth2ClientLocalServiceProvisioner
    ),
}

_RUNTIME_CELL_LIFECYCLES: dict[str, type[RuntimeCellLifecycle]] = {
    "desktop-macos-native": NativeDesktopMacOSProvisioner,
    "desktop-linux-native": NativeDesktopLinuxProvisioner,
    "desktop-windows-native": NativeDesktopWindowsProvisioner,
}


def get_provisioner(
    contract: EnvironmentContract,
    *,
    station_profiles: Mapping[str, str] | None = None,
    service_profiles: Mapping[str, str] | None = None,
) -> EnvironmentProvisioner:
    provisioner_class = _PROVISIONERS.get(contract.id)
    if provisioner_class is None:
        raise ProvisioningError(
            f"no provisioner registered for environment: {contract.id}"
        )
    if provisioner_class is HomeStationProvisioner:
        if station_profiles:
            raise ProvisioningError(
                f"environment {contract.id!r} does not accept station profile bindings"
            )
        return provisioner_class(
            contract,
            service_profiles=service_profiles,
        )
    if provisioner_class is CrossStationSocialNativeProvisioner:
        if (
            station_profiles
            and service_profiles
            and dict(station_profiles) != dict(service_profiles)
        ):
            raise ProvisioningError(
                f"environment {contract.id!r} received conflicting "
                "station and service profile bindings"
            )
        return provisioner_class(
            contract,
            station_profiles=service_profiles or station_profiles,
        )
    if provisioner_class in (
        NativeTauriEmbeddedWebDriverProvisioner,
        NativeTauriSingleStationWebDriverProvisioner,
    ):
        if service_profiles:
            raise ProvisioningError(
                f"environment {contract.id!r} does not accept service profile bindings"
            )
        return provisioner_class(
            contract,
            station_profiles=station_profiles,
        )
    if provisioner_class is MobileAndroidPhysicalProvisioner:
        if service_profiles:
            raise ProvisioningError(
                f"environment {contract.id!r} does not accept service profile bindings"
            )
        return provisioner_class(
            contract,
            station_profiles=station_profiles,
        )
    if provisioner_class is MobileStationLifecycleSimulatorProvisioner:
        if service_profiles:
            raise ProvisioningError(
                f"environment {contract.id!r} does not accept service profile bindings"
            )
        return provisioner_class(
            contract,
            station_profiles=station_profiles,
        )
    if provisioner_class in {
        ChatMixedNativeProvisioner,
        MobileDirectSimulatorProvisioner,
        MobileSearchSimulatorProvisioner,
        MobileRelaySimulatorProvisioner,
        MobileSocialIOSSimulatorProvisioner,
        MobileSocialSimulatorProvisioner,
        SocialCrossStationMobileDesktopProvisioner,
        StationAccessNativeProvisioner,
    }:
        return provisioner_class(
            contract,
            station_profiles=station_profiles,
            service_profiles=service_profiles,
        )
    if station_profiles or service_profiles:
        raise ProvisioningError(
            f"environment {contract.id!r} does not accept runtime profile bindings"
        )
    return provisioner_class(contract)


def get_runtime_cell_lifecycle(
    cell_id: str, *, provisioner: EnvironmentProvisioner | None = None,
) -> RuntimeCellLifecycle:
    if cell_id in ("mobile-ios-native", "mobile-android-native"):
        from .mobile_runtime_cell import MobileRuntimeCellLifecycle

        return MobileRuntimeCellLifecycle(cell_id, provisioner=provisioner)
    lifecycle_class = _RUNTIME_CELL_LIFECYCLES.get(cell_id)
    if lifecycle_class is None:
        raise ProvisioningError(
            f"runtime-cell lifecycle is not implemented for {cell_id!r}"
        )
    lifecycle = lifecycle_class()
    if lifecycle.contract.cell_id != cell_id:
        raise ProvisioningError(
            f"runtime-cell lifecycle resolved {lifecycle.contract.cell_id!r} "
            f"for requested cell {cell_id!r}"
        )
    return lifecycle


__all__ = [
    "ChatMixedNativeProvisioner",
    "ChatStorageNativeProvisioner",
    "XConfigHomeProvisioner",
    "CrossStationSocialNativeProvisioner",
    "NativeTauriSingleStationWebDriverProvisioner",
    "DesktopPrimaryNavigationNativeProvisioner",
    "DesktopShellNativeProvisioner",
    "HomeStationProvisioner",
    "MobileDirectSimulatorProvisioner",
    "MobileIOSLayoutSimulatorProvisioner",
    "MobileAndroidPhysicalProvisioner",
    "MobileNativeProvisioner",
    "MobileRelaySimulatorProvisioner",
    "MobileSimulatorProvisioner",
    "MobileSocialIOSSimulatorProvisioner",
    "MobileSocialSimulatorProvisioner",
    "MobileStationLifecycleSimulatorProvisioner",
    "SocialCrossStationMobileDesktopProvisioner",
    "StationAccessDesktopOAuthNativeProvisioner",
    "StationAccessDualRelayProvisioner",
    "StationAccessNativeProvisioner",
    "StationAccessRelayRoleProvisioner",
    "NativeDesktopLinuxProvisioner",
    "NativeDesktopMacOSProvisioner",
    "NativeDesktopWindowsProvisioner",
    "NativeTauriEmbeddedWebDriverProvisioner",
    "NativeTauriCurrentProfileProvisioner",
    "NodeConnectivityAgentFencingProvisioner",
    "NodeConnectivityDurableEventsProvisioner",
    "NodeConnectivityOSSFencingProvisioner",
    "NodeConnectivitySharedAccessProvisioner",
    "OAuth2ClientLocalBrowserProvisioner",
    "OAuth2ClientLocalServiceProvisioner",
    "get_provisioner",
    "get_runtime_cell_lifecycle",
]
