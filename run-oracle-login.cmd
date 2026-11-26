@echo off
cd /d c:\Users\Administration\CodeBuddy\20261114102056\word-checkin
npx -y @steipete/oracle --engine browser --browser-manual-login --browser-keep-browser --browser-manual-login-profile-dir "C:\Users\Administration\.oracle\browser-profile" -p "HI" > oracle-login.log 2>&1
