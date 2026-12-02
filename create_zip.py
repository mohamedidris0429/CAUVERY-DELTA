import os
import zipfile

def create_project_zip():
    zip_filename = '/cauvery-delta-mobility-complete.zip'
    print(f"Creating {zip_filename}...")
    
    exclude_dirs = {
        'node_modules', '.git', 'dist', 'dist-rider', 'dist-captain', 'dist-admin', 
        '.aistudio', '.local', '.cache'
    }
    exclude_files = {
        '.DS_Store', 'Thumbs.db', 'cauvery-delta-mobility-complete.zip'
    }

    # Standard gradlew content for Linux/macOS
    gradlew_content = """#!/usr/bin/env sh
org_gradle_jvmargs=""
app_name="Gradle"
command -v java >/dev/null 2>&1 || {
    echo >&2 "Error: Java not found. Please install Java 17 or newer."
    exit 1
}
DIRNAME=$(dirname "$0")
PROGNAME=$(basename "$0")
javacmd="java"
exec "$javacmd" -Xmx64m -Xms64m -jar "$DIRNAME/gradle/wrapper/gradle-wrapper.jar" "$@"
"""

    # Standard gradlew.bat content for Windows
    gradlew_bat_content = """@if "%DEBUG%" == "" @echo off
setlocal
set DIRNAME=%~dp0
if "%DIRNAME%" == "" set DIRNAME=.
set APP_BASE_NAME=%~n0
set APP_HOME=%DIRNAME%
java -version >NUL 2>&1
if %ERRORLEVEL% EQU 0 goto execute
echo Error: Java not found. Please install Java 17 or newer.
exit /b 1
:execute
java -Xmx64m -Xms64m -jar "%APP_HOME%\\gradle\\wrapper\\gradle-wrapper.jar" %*
endlocal
"""

    root_dir = '/app'
    if not os.path.exists(root_dir):
        root_dir = '.'

    # Ensure gradlew and gradlew.bat exist in mobile/rider/android and mobile/captain/android
    for app_name in ['rider', 'captain']:
        android_dir = os.path.join(root_dir, 'mobile', app_name, 'android')
        if os.path.exists(android_dir):
            gw_path = os.path.join(android_dir, 'gradlew')
            gw_bat_path = os.path.join(android_dir, 'gradlew.bat')
            if not os.path.exists(gw_path):
                with open(gw_path, 'w') as f:
                    f.write(gradlew_content)
                os.chmod(gw_path, 0o755)
            if not os.path.exists(gw_bat_path):
                with open(gw_bat_path, 'w') as f:
                    f.write(gradlew_bat_content)

    with zipfile.ZipFile(zip_filename, 'w', zipfile.ZIP_DEFLATED) as zipf:
        for foldername, subfolders, filenames in os.walk(root_dir):
            # Modify subfolders in-place to skip excluded directories
            subfolders[:] = [d for d in subfolders if d not in exclude_dirs and not d.startswith('.')]
            
            for filename in filenames:
                if filename in exclude_files:
                    continue
                if filename.endswith('.zip') or filename.endswith('.tar.gz'):
                    continue
                
                file_path = os.path.join(foldername, filename)
                # Compute relative arcname from root_dir
                arcname = os.path.relpath(file_path, root_dir)
                
                # Double check exclusions on arcname parts
                parts = arcname.split(os.sep)
                if any(p in exclude_dirs for p in parts):
                    continue
                
                try:
                    zipf.write(file_path, arcname)
                    print(f"Added: {arcname}")
                except Exception as e:
                    print(f"Error adding {file_path}: {e}")

    print(f"ZIP archive successfully created at {zip_filename} ({os.path.getsize(zip_filename)} bytes)")

if __name__ == '__main__':
    create_project_zip()
