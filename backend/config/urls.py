from core.views.climate.map import Map
from core.views.workspace import Workspace
from core.views.resources.connections import Gateways, Channels
from django.urls import include, path
from rest_framework.routers import SimpleRouter
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from core.views.accounts import CSRF, Login, Logout, Me, Users
from core.views.resources.facilities import Houses, Zones, Sensors
from core.views.climate.endpoints import Overview, Alerts, Readings, Runs

router = SimpleRouter()
for route, view in [
    ("users", Users),
    ("gateways", Gateways),
    ("channels", Channels),
    ("greenhouses", Houses),
    ("zones", Zones),
    ("sensors", Sensors),
    ("alerts", Alerts),
    ("simulation/runs", Runs),
]:
    router.register(route, view)
routes = [
    path(key + "/", view.as_view())
    for key, view in [
        ("auth/csrf", CSRF),
        ("auth/login", Login),
        ("auth/logout", Logout),
        ("auth/me", Me),
        ("overview", Overview),
        ("map", Map),
        ("readings", Readings),
    ]
]
urlpatterns = [
    path("api/v1/workspace/<int:pk>/", Workspace.as_view()),
    path("api/v1/", include(routes + router.urls)),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema")),
]
