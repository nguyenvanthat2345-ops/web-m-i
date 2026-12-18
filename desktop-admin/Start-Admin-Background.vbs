Option Explicit

Dim fso, shell, scriptDir, rootDir, adminUrl, viteBin, logPath
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
adminUrl = "http://localhost:3000/api/health"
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

If fso.FileExists(viteBin) Then
    If Not IsServerReady(adminUrl) Then
        shell.Run "cmd.exe /c cd /d """ & rootDir & """ && npm run admin > """ & logPath & """ 2>&1", 0, False
    End If
End If
