param(
  [string]$Action = "inspect",
  [string]$WindowTitle = "",
  [int]$MaxElements = 80,
  [int]$MaxDepth = 6,
  [string]$ElementOp = "invoke",
  [string]$AutomationId = "",
  [string]$Name = "",
  [string]$ControlType = "",
  [string]$Value = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$AllowedTypes = @(
  $CT::Button, $CT::Edit, $CT::ComboBox, $CT::TabItem,
  $CT::MenuItem, $CT::CheckBox, $CT::ListItem, $CT::Hyperlink
)

function Get-TargetWindow {
  param([string]$TitleQuery)
  if ([string]::IsNullOrWhiteSpace($TitleQuery)) {
    return $AE::FocusedElement
  }
  $root = $AE::RootElement
  $children = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  $q = $TitleQuery.ToLowerInvariant()
  foreach ($w in $children) {
    try {
      if ($w.Current.Name -and $w.Current.Name.ToLowerInvariant().Contains($q)) {
        return $w
      }
    } catch {}
  }
  return $null
}

function Get-TopWindow {
  param([object]$El)
  if ($null -eq $El) { return $null }
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $cur = $El
  while ($null -ne $cur) {
    $parent = $null
    try { $parent = $walker.GetParent($cur) } catch { break }
    if ($null -eq $parent -or $parent.Equals($AE::RootElement)) { return $cur }
    $cur = $parent
  }
  return $El
}

function Get-ElementPatterns {
  param([object]$El)
  $names = @()
  try {
    foreach ($p in $El.GetSupportedPatterns()) {
      $names += $p.ProgrammaticName.Replace("PatternIdentifiers.Pattern", "")
    }
  } catch {}
  return $names
}

function Get-ElementValue {
  param([object]$El)
  $vp = $null
  try {
    if ($El.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
      return [string]$vp.Current.Value
    }
  } catch {}
  return ""
}

function Read-ElementState {
  param([object]$El)
  $r = $El.Current.BoundingRectangle
  $wVal = 0; $hVal = 0; $xVal = 0; $yVal = 0
  if (-not $r.IsEmpty -and [double]::IsFinite($r.Width) -and [double]::IsFinite($r.Height)) {
    $xVal = [int][Math]::Round($r.X)
    $yVal = [int][Math]::Round($r.Y)
    $wVal = [int][Math]::Round($r.Width)
    $hVal = [int][Math]::Round($r.Height)
  }
  $typeName = ""
  try { $typeName = $El.Current.ControlType.ProgrammaticName.Replace("ControlType.", "") } catch {}
  $toggleState = $null
  $tp = $null
  try {
    if ($El.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$tp)) {
      $toggleState = [string]$tp.Current.ToggleState
    }
  } catch {}
  return [PSCustomObject]@{
    name = [string]$El.Current.Name
    controlType = $typeName
    automationId = [string]$El.Current.AutomationId
    value = (Get-ElementValue $El)
    enabled = [bool]$El.Current.IsEnabled
    toggleState = $toggleState
    rect = [PSCustomObject]@{ x = $xVal; y = $yVal; w = $wVal; h = $hVal }
    patterns = (Get-ElementPatterns $El)
  }
}

$targetBase = Get-TargetWindow $WindowTitle
$targetWin = if ([string]::IsNullOrWhiteSpace($WindowTitle)) { Get-TopWindow $targetBase } else { $targetBase }
if ($null -eq $targetWin) {
  [PSCustomObject]@{ ok = $false; verified = $false; error = "Target window not found" } | ConvertTo-Json -Depth 5 -Compress
  exit 0
}

if ($Action -eq "inspect") {
  $results = New-Object System.Collections.Generic.List[object]
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $stack = New-Object System.Collections.Generic.Stack[object]
  $stack.Push([PSCustomObject]@{ el = $targetWin; depth = 0 })

  while ($stack.Count -gt 0 -and $results.Count -lt $MaxElements) {
    $node = $stack.Pop()
    $el = $node.el
    $d = $node.depth
    try {
      if ($d -gt 0 -and ($AllowedTypes -contains $el.Current.ControlType)) {
        $results.Add((Read-ElementState $el))
        if ($results.Count -ge $MaxElements) { break }
      }
      if ($d -lt $MaxDepth) {
        $child = $walker.GetFirstChild($el)
        $childrenList = New-Object System.Collections.Generic.List[object]
        while ($null -ne $child) {
          $childrenList.Add($child)
          $child = $walker.GetNextSibling($child)
        }
        for ($i = $childrenList.Count - 1; $i -ge 0; $i--) {
          $stack.Push([PSCustomObject]@{ el = $childrenList[$i]; depth = $d + 1 })
        }
      }
    } catch {}
  }

  [PSCustomObject]@{
    ok = $true
    verified = $true
    windowTitle = [string]$targetWin.Current.Name
    processId = [int]$targetWin.Current.ProcessId
    elements = $results
  } | ConvertTo-Json -Depth 6 -Compress
  exit 0
}

if ($Action -eq "act") {
  $conds = New-Object System.Collections.Generic.List[System.Windows.Automation.Condition]
  if (-not [string]::IsNullOrWhiteSpace($AutomationId)) {
    $conds.Add((New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, $AutomationId)))
  }
  if (-not [string]::IsNullOrWhiteSpace($Name)) {
    $conds.Add((New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $Name, [System.Windows.Automation.PropertyConditionFlags]::IgnoreCase)))
  }
  if (-not [string]::IsNullOrWhiteSpace($ControlType)) {
    $matchedType = $AllowedTypes | Where-Object { $_.ProgrammaticName -eq "ControlType.$ControlType" } | Select-Object -First 1
    if ($null -ne $matchedType) {
      $conds.Add((New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $matchedType)))
    }
  }
  if ($conds.Count -eq 0) {
    [PSCustomObject]@{ ok = $false; verified = $false; error = "Provide automationId or name" } | ConvertTo-Json -Compress
    exit 0
  }
  $finalCond = if ($conds.Count -eq 1) { $conds[0] } else { New-Object System.Windows.Automation.AndCondition($conds.ToArray()) }
  $found = $targetWin.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $finalCond)
  if ($null -eq $found) {
    [PSCustomObject]@{ ok = $false; verified = $false; error = "UIA element not found" } | ConvertTo-Json -Compress
    exit 0
  }

  $ok = $false
  switch ($ElementOp.ToLowerInvariant()) {
    "invoke" {
      $inv = $null
      if ($found.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$inv)) {
        $inv.Invoke(); $ok = $true
      }
    }
    "set_value" {
      $vp = $null
      if ($found.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
        $vp.SetValue($Value); $ok = $true
      }
    }
    "focus" {
      $found.SetFocus(); $ok = $true
    }
    "toggle" {
      $tp = $null
      if ($found.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$tp)) {
        $tp.Toggle(); $ok = $true
      }
    }
  }

  Start-Sleep -Milliseconds 120
  $after = Read-ElementState $found
  [PSCustomObject]@{
    ok = $ok
    verified = $ok
    element = $Name + $AutomationId
    afterState = $after
    error = if ($ok) { $null } else { "Operation $ElementOp unsupported on element" }
  } | ConvertTo-Json -Depth 6 -Compress
  exit 0
}

[PSCustomObject]@{ ok = $false; verified = $false; error = "Unknown action: $Action" } | ConvertTo-Json -Compress
