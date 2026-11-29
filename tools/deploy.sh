#!/bin/sh
# Публикует папку web на GitHub Pages (ветка gh-pages):  sh tools/deploy.sh
# Перед этим изменения должны быть закоммичены в main.
set -e
cd "$(dirname "$0")/.."
git push origin main
git push origin "$(git subtree split --prefix web main)":refs/heads/gh-pages --force
echo "Готово: https://yogan-id.github.io/gamewithwords/ (обновится через минуту)"
