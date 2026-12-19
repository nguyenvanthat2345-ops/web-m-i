Option Explicit

Dim fso, shell, scriptDir, rootDir, adminUrl, healthUrl, viteBin, logPath
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
adminUrl = "http://localhost:3000/?mode=admin"
healthUrl = "http://127.0.0.1:3000/api/health"
viteBin = rootDir & "\node_modules\.bin\vite.cmd"
logPath = scriptDir & "\admin-server.log"

Function IsServerReady(url)
    On Error Resume Next
    Dim http
    Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
    If Err.Number <> 0 Then
        Err.Clear
        Set http = CreateObject("MSXML2.XMLHTTP")
    Else
        http.setTimeouts 400, 400, 800, 800
    End If

    http.Open "GET", url, False
    http.Send
    If Err.Number = 0 And http.Status >= 200 And http.Status < 500 Then
        IsServerReady = True
    Else
        IsServerReady = False
    End If
    Err.Clear
    On Error GoTo 0
End Function

Function FindAppBrowser()
    Dim candidates(4), i, expanded
    candidates(0) = "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
    candidates(1) = "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
    candidates(2) = "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
    candidates(3) = "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
    candidates(4) = "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"

    For i = 0 To UBound(candidates)
        expanded = shell.ExpandEnvironmentStrings(candidates(i))
        If fso.FileExists(expanded) Then
            FindAppBrowser = expanded
            Exit Function
        End If
    Next
    FindAppBrowser = ""
End Function

If Not fso.FileExists(rootDir & "\package.json") Then
    MsgBox "Khong tim thay package.json tai: " & rootDir & vbCrLf & vbCrLf & _
           "Hay giu file trong thu muc desktop-admin cua du an.", _
           vbCritical, "Nostaldern Admin Studio"
    WScript.Quit 1
End If

If Not IsServerReady(healthUrl) Then
    If Not fso.FileExists(viteBin) Then
        MsgBox "Chua cai dat thu vien (node_modules) tai:" & vbCrLf & rootDir & vbCrLf & vbCrLf & _
               "Vui long nhap dup file desktop-admin\Install-Nostaldern-Admin.bat truoc khi mo Admin.", _
               vbExclamation, "Nostaldern Admin Studio"
        WScript.Quit 1
    End If

    Dim startCmd
    startCmd = "cmd.exe /c cd /d """ & rootDir & """ && npm run admin > """ & logPath & """ 2>&1"
    shell.Run startCmd, 0, False

    Dim attempts, ready
    ready = False
    For attempts = 1 To 60
        WScript.Sleep 500
        If IsServerReady(healthUrl) Then
            ready = True
            Exit For
        End If
    Next

    If Not ready Then
        MsgBox "Khong the khoi dong Nostaldern Admin Desktop tren cong 3000." & vbCrLf & vbCrLf & _
               "Hay xem file log: " & logPath & vbCrLf & _
               "Hoac mo Terminal trong thu muc du an va chay: npm run admin", _
               vbCritical, "Nostaldern Admin Studio"
        WScript.Quit 1
    End If
End If

Dim browserPath, profileDir
browserPath = FindAppBrowser()
profileDir = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%\NostaldernAdminStudio")

If browserPath <> "" Then
    shell.Run """" & browserPath & """ --app=" & adminUrl & _
              " --user-data-dir=""" & profileDir & """ --window-size=1360,860", 1, False
Else
    shell.Run adminUrl, 1, False
End If
