from rest_framework.decorators import action
from drf_spectacular.utils import extend_schema
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.models import User
from django.middleware.csrf import get_token
from django.views.decorators.csrf import csrf_protect
from django.utils.decorators import method_decorator
from django.db import transaction, IntegrityError
from rest_framework import serializers as sz, permissions, viewsets, mixins
from rest_framework.response import Response
from rest_framework.views import APIView, exception_handler
from rest_framework.exceptions import ValidationError, PermissionDenied
from rest_framework.pagination import PageNumberPagination
from core.services.monitoring import Conflict

from core.access import ROLES, resolve, memberships
from core.models import Membership, Organization


def errors(exc, context):
    if isinstance(exc, IntegrityError):
        exc = Conflict("Такое значение уже используется")
    res = exception_handler(exc, context)
    if res is None:
        return
    fields = res.data if isinstance(res.data, dict) else {}
    msg = fields.get("detail") or next(iter(fields.values()), res.data)
    if isinstance(msg, list):
        msg = msg[0]
    code = getattr(exc, "default_code", "error")
    if res.status_code == 403 and not context["request"].user.is_authenticated:
        code = "session"
    res.data = {"code": code, "message": str(msg), "fields": fields}
    return res


class Pages(PageNumberPagination):
    page_size = 25


class Base(viewsets.GenericViewSet):
    pagination_class = Pages
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    @transaction.atomic
    def dispatch(self, *a, **kw):
        return super().dispatch(*a, **kw)

    def handle_exception(self, exc):
        transaction.set_rollback(True)
        return super().handle_exception(exc)


class Profile(sz.ModelSerializer):
    role = sz.ChoiceField(choices=ROLES)
    password = sz.CharField(
        write_only=True, min_length=8, required=False, trim_whitespace=False
    )

    class Meta:
        model = User
        fields = ["id", "username", "role", "is_active", "password"]

    def to_representation(self, obj):
        request = self.context["request"]
        m = Membership.objects.get(user=obj, organization=request.org)
        result = {
            "id": obj.pk,
            "role": m.role,
            "username": obj.username,
            "is_active": m.enabled and obj.is_active,
        }
        if self.context.get("session"):
            result.update(
                organization=request.org.pk,
                organizations=[
                    {
                        "id": x.organization_id,
                        "name": x.organization.name,
                        "role": x.role,
                        "demo": x.organization.demo,
                    }
                    for x in memberships(obj)
                ],
            )
        return result

    def create(self, data):
        r = data.pop("role")
        if not data.get("password"):
            raise ValidationError({"password": "Укажите пароль"})
        enabled = data.pop("is_active", True)
        user = User.objects.create_user(**data)
        Membership.objects.create(
            user=user, role=r, organization=self.context["request"].org, enabled=enabled
        )
        return user

    def update(self, user, data):
        if set(self.initial_data) - {"role", "is_active"}:
            raise ValidationError("Можно менять только роль и активность")
        org = self.context["request"].org
        m = Membership.objects.get(organization=org, user=user)
        m.enabled = data.get("is_active", m.enabled)
        m.role = data.get("role", m.role)
        m.save()
        if not Membership.objects.filter(
            organization=org, role="admin", enabled=True, user__is_active=True
        ).exists():
            raise Conflict("Нужен хотя бы один активный администратор")
        return user


def session(request, user):
    return Profile(user, context={"request": request, "session": True}).data


class AccessData(sz.Serializer):
    username = sz.CharField()
    role = sz.ChoiceField(choices=ROLES)


class OrgData(sz.Serializer):
    id = sz.IntegerField()
    name = sz.CharField()
    demo = sz.BooleanField()
    role = sz.ChoiceField(choices=ROLES)


class SessionData(Profile):
    organization = sz.IntegerField()
    organizations = OrgData(many=True)

    class Meta(Profile.Meta):
        fields = Profile.Meta.fields + ["organization", "organizations"]


class Users(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.RetrieveModelMixin,
    Base,
):
    queryset = User.objects.order_by("pk")
    serializer_class = Profile
    read_role = "admin"
    write_role = "admin"

    def get_queryset(self):
        return self.queryset.filter(
            membership__organization=getattr(self.request, "org", None)
        )

    @extend_schema(request=AccessData, responses={201: Profile})
    @action(detail=False, methods=["post"])
    def link(self, request):
        form = AccessData(data=request.data)
        form.is_valid(raise_exception=True)
        allowed = (
            memberships(request.user).filter(role="admin").values("organization_id")
        )
        user = User.objects.filter(
            username=form.validated_data["username"],
            is_active=True,
            membership__organization_id__in=allowed,
            membership__enabled=True,
        ).first()
        if not user:
            raise ValidationError(
                "Нет такого активного сотрудника в доступных вам для управления организациях"
            )
        Membership.objects.create(
            user=user, organization=request.org, role=form.validated_data["role"]
        )
        return Response(self.get_serializer(user).data, status=201)

    def partial_update(self, request, *args, **kwargs):
        Organization.objects.select_for_update().get(pk=request.org.pk)
        if resolve(request, request.user) != "admin":
            raise PermissionDenied()
        return super().partial_update(request, *args, **kwargs)


class Credentials(sz.Serializer):
    username = sz.CharField()
    password = sz.CharField(trim_whitespace=False, write_only=True)


class Result(sz.Serializer):
    ok = sz.BooleanField()


class CSRF(APIView):
    permission_classes = [permissions.AllowAny]
    serializer_class = Result

    def get(self, request):
        get_token(request)
        return Response({"ok": True})


@method_decorator(csrf_protect, name="dispatch")
class Login(APIView):
    permission_classes = [permissions.AllowAny]
    serializer_class = Credentials

    @extend_schema(responses=SessionData)
    def post(self, request):
        form = Credentials(data=request.data)
        form.is_valid(raise_exception=True)
        user = authenticate(request, **form.validated_data)
        if not user or not resolve(request, user):
            raise ValidationError("Неверные данные или учётная запись отключена")
        login(request, user)
        return Response(session(request, user))


@extend_schema(request=None, responses={204: None})
class Logout(APIView):
    permission_classes = [permissions.IsAuthenticated]
    serializer_class = Result

    def post(self, request):
        logout(request)
        return Response(status=204)


class Me(APIView):
    serializer_class = SessionData

    def get(self, request):
        return Response(session(request, request.user))


def csrf_failure(request, reason=""):
    from django.http import JsonResponse

    return JsonResponse(
        dict(code="csrf", message="Обновите страницу для повторного входа", fields={}),
        status=403,
    )
