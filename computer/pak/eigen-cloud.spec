Name: eigen-cloud
Version: %{versie}
Release: 1
Summary: Eigen Cloud op je computer
License: AGPL-3.0-only
URL: https://github.com/renevanes/own-cloud
Recommends: xdg-utils
AutoReqProv: no
%global debug_package %{nil}
%description
Houdt mappen op je computer gelijk met je eigen cloud, ook zonder verbinding.
%install
cp -r %{bron}/. %{buildroot}/
%files
/usr/bin/eigen-cloud
/usr/share/applications/eigen-cloud.desktop
/usr/share/icons/hicolor/256x256/apps/eigen-cloud.png
/usr/share/icons/hicolor/scalable/apps/eigen-cloud.svg
%doc /usr/share/doc/eigen-cloud/copyright
